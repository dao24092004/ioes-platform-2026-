import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  KafkaConsumer,
  EventEnvelope,
  createLogger,
  ProcessedEvent,
  KAFKA_TOPICS,
} from '@ioes/common-node';
import { DgraphClient } from './dgraph.client';
import {
  UPSERT_TOPIC_MUTATION,
  DELETE_TOPIC_MUTATION,
  TOPIC_EXISTS_QUERY,
  GET_TOPIC_BY_ID_QUERY,
  LINK_CHILD_TOPICS_MUTATION,
} from './graphql/topic.queries';

/**
 * ADR-012: Topic Sync Consumer
 *
 * Consumes TopicCreated, TopicUpdated, TopicDeleted events
 * từ content-service và sync sang Dgraph (read-side cache).
 *
 * Idempotency: dùng atomic claim pattern (PostgreSQL ON CONFLICT DO NOTHING)
 * như DgraphSyncConsumer.
 */
type ClaimResult = 'CLAIMED' | 'ALREADY_PROCESSED';

export interface TopicPayload {
  id: string;
  name: string;
  slug: string;
  description?: string;
  parentTopicId?: string;
  level: number;
}

export interface TopicDeletedPayload {
  id: string;
  reason: string;
}

@Injectable()
export class TopicSyncConsumer {
  private readonly logger = createLogger(TopicSyncConsumer.name);
  private readonly consumerGroup: string;

  constructor(
    private readonly dgraph: DgraphClient,
    private readonly kafkaConsumer: KafkaConsumer,
    @InjectRepository(ProcessedEvent)
    private readonly processedRepo: Repository<ProcessedEvent>,
    cfg: ConfigService,
  ) {
    this.consumerGroup =
      cfg.get<string>('CONSUMER_GROUP') ?? 'exam-suite-topic-sync';

    this.subscribeAll();
  }

  async start(): Promise<void> {
    await this.kafkaConsumer.start();
  }

  private subscribeAll(): void {
    this.kafkaConsumer.subscribe<TopicPayload>(
      KAFKA_TOPICS.TOPIC_CREATED,
      (envelope) => this.handleUpsert(envelope),
      { groupId: this.consumerGroup, fromBeginning: false },
    );

    this.kafkaConsumer.subscribe<TopicPayload>(
      KAFKA_TOPICS.TOPIC_UPDATED,
      (envelope) => this.handleUpsert(envelope),
      { groupId: this.consumerGroup, fromBeginning: false },
    );

    this.kafkaConsumer.subscribe<TopicDeletedPayload>(
      KAFKA_TOPICS.TOPIC_DELETED,
      (envelope) => this.handleDelete(envelope),
      { groupId: this.consumerGroup, fromBeginning: false },
    );

    this.logger.log(
      `TopicSyncConsumer registered 3 subscriptions on group ${this.consumerGroup}`,
    );
  }

  private async claimEvent(
    envelope: EventEnvelope,
  ): Promise<ClaimResult> {
    try {
      const result = await this.processedRepo
        .createQueryBuilder()
        .insert()
        .into(ProcessedEvent)
        .values({
          eventId: envelope.eventId,
          eventType: envelope.eventType,
          aggregateId: envelope.aggregateId,
          aggregateType: envelope.aggregateType,
        })
        .orIgnore()
        .execute();

      const claimed = (result.identifiers?.length ?? 0) > 0;

      if (!claimed) {
        return 'ALREADY_PROCESSED';
      }
      return 'CLAIMED';
    } catch (err) {
      this.logger.error(
        `Claim failed for eventId=${envelope.eventId}: ${(err as Error).message}`,
      );
      throw err;
    }
  }

  private async releaseClaim(eventId: string): Promise<void> {
    await this.processedRepo.delete({ eventId });
  }

  /**
   * Node topic cha đã tồn tại trong Dgraph chưa?
   *
   * Lỗi Dgraph được ném ra (không nuốt thành `false`): nuốt lỗi sẽ bỏ edge
   * `parentTopic` rồi đánh dấu event đã xử lý ⇒ mất liên kết cha–con.
   */
  private async topicExists(topicId: string): Promise<boolean> {
    const data = await this.dgraph.query<{ queryTopic?: Array<{ id: string }> }>(
      TOPIC_EXISTS_QUERY,
      { id: topicId },
    );
    return (data.queryTopic?.length ?? 0) > 0;
  }

  /** `createdAt` của node đã có trong Dgraph (nếu có). */
  private async existingCreatedAt(topicId: string): Promise<string | undefined> {
    const data = await this.dgraph.query<{ getTopic?: { createdAt?: string } }>(
      GET_TOPIC_BY_ID_QUERY,
      { id: topicId },
    );
    return data.getTopic?.createdAt ?? undefined;
  }

  private async handleUpsert(
    envelope: EventEnvelope<TopicPayload>,
  ): Promise<void> {
    const claim = await this.claimEvent(envelope);
    if (claim === 'ALREADY_PROCESSED') {
      this.logger.debug(
        `Skip duplicate topic eventId=${envelope.eventId} topicId=${envelope.payload.id}`,
      );
      return;
    }

    const p = envelope.payload;
    const eventTime = envelope.occurredAt ?? new Date().toISOString();

    // Toàn bộ phần đọc Dgraph + ghi nằm trong try: lỗi bất kỳ ⇒ release claim
    // và throw để Kafka retry, thay vì ghi dữ liệu thiếu rồi đánh dấu xong.
    try {
      // Dgraph v25: nested `parentTopic: { id }` chỉ hợp lệ khi node CHA đã
      // tồn tại. Nếu chưa, Dgraph cố tạo implicit node ⇒ đòi `name`/`slug`/
      // `createdAt`/`updatedAt` ⇒ mutation reject ("type Topic requires a value
      // for field name") ⇒ toàn bộ topic không sync được.
      // ⇒ chỉ gắn `parentTopic` khi cha đã có; luôn lưu `parentTopicId` để khi
      // cha sync xong thì LINK_CHILD_TOPICS_MUTATION gắn lại edge.
      let parentTopic: { id: string } | undefined;
      if (p.parentTopicId) {
        if (await this.topicExists(p.parentTopicId)) {
          parentTopic = { id: p.parentTopicId };
        } else {
          this.logger.warn(
            `Parent topic ${p.parentTopicId} not in Dgraph yet — topic ${p.id} will be linked when the parent syncs`,
          );
        }
      }

      // `upsert: true` ghi đè mọi field gửi lên. `AddTopicInput` bắt buộc có
      // `createdAt`, nên với node đã tồn tại phải gửi lại giá trị cũ — nếu gán
      // thời điểm event, mỗi lần TopicUpdated sẽ làm "trôi" ngày tạo.
      const createdAt = (await this.existingCreatedAt(p.id)) ?? eventTime;

      const input = {
        id: p.id,
        name: p.name,
        slug: p.slug,
        description: p.description,
        parentTopic,
        parentTopicId: p.parentTopicId,
        level: p.level,
        createdAt,
        updatedAt: eventTime,
      };

      await this.dgraph.query(UPSERT_TOPIC_MUTATION, { input });
      await this.dgraph.query(LINK_CHILD_TOPICS_MUTATION, { id: p.id });
      this.logger.debug(
        `Synced ${envelope.eventType} topicId=${p.id} eventId=${envelope.eventId}`,
      );
    } catch (err) {
      await this.releaseClaim(envelope.eventId).catch((releaseErr) =>
        this.logger.error(
          `Failed to release claim: ${(releaseErr as Error).message}`,
        ),
      );
      this.logger.error(
        `Failed to sync topic ${p.id}: ${(err as Error).message}`,
      );
      throw err;
    }
  }

  private async handleDelete(
    envelope: EventEnvelope<TopicDeletedPayload>,
  ): Promise<void> {
    const claim = await this.claimEvent(envelope);
    if (claim === 'ALREADY_PROCESSED') {
      this.logger.debug(
        `Skip duplicate topic delete eventId=${envelope.eventId}`,
      );
      return;
    }

    const p = envelope.payload;

    try {
      await this.dgraph.query(DELETE_TOPIC_MUTATION, { id: p.id });
      this.logger.debug(
        `Deleted topic topicId=${p.id} eventId=${envelope.eventId}`,
      );
    } catch (err) {
      await this.releaseClaim(envelope.eventId).catch((releaseErr) =>
        this.logger.error(
          `Failed to release claim: ${(releaseErr as Error).message}`,
        ),
      );
      this.logger.error(
        `Failed to delete topic ${p.id}: ${(err as Error).message}`,
      );
      throw err;
    }
  }
}