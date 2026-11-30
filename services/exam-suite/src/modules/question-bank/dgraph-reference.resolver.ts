import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { StructuredLogger } from '@ioes/common-node';
import { Question } from './entities/question.entity';
import { ContentServiceClient, Topic } from './content-service.client';
import { DgraphClient } from './dgraph.client';
import { GET_TOPIC_BY_ID_QUERY } from './graphql/topic.queries';
import {
  toDgraphDifficulty,
  toDgraphQuestionType,
} from './dgraph-enum.mapper';

/**
 * Nested reference shape trong `AddQuestionInput` của Dgraph v25.
 *
 * Mỗi field gốc bắt buộc của type đích (`Topic`, `Question`) đều phải có mặt
 * khi Dgraph phải TẠO MỚI node đích. Xem verify trong
 * `docs/03-development/specs/2026-11-15-dgraph-question-bank-sync-spec.md`.
 */
export interface TopicRef {
  id: string;
  name: string;
  slug: string;
  description?: string;
  level?: number;
  createdAt: string;
  updatedAt: string;
}

export interface QuestionRef {
  id: string;
  questionText: string;
  questionType: string;
  difficulty: string;
  points: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  topic: TopicRef;
}

/**
 * Resolver cho các nested reference mà `DgraphSyncConsumer` gửi sang Dgraph.
 *
 * ## Vì sao cần service này
 *
 * Dgraph v25 `upsert: true` với nested ref:
 * - node đích **đã tồn tại** → chỉ tạo edge, `{ id }` là đủ.
 * - node đích **chưa tồn tại** → Dgraph cố tạo *implicit node* ⇒ **bắt buộc
 *   đủ mọi field không-null** của type đích, nếu không mutation bị reject:
 *   `type Topic requires a value for field name` /
 *   `type Question requires a value for field questionText`.
 *
 * ⇒ Consumer phải gửi nested ref **đầy đủ** để không phụ thuộc thứ tự sync.
 *
 * ## Skill
 *
 * `requiresSkills` **không** được resolve ở đây: toàn hệ thống không có bảng
 * `skills` (đã verify ở `ioes_content` và `ioes_exam`) và `questions.skill_ids`
 * NULL ở 100% câu hỏi ⇒ không có nguồn để sinh `Skill.name`/`Skill.slug`
 * (cả hai đều bắt buộc). Xem OQ-1 trong SPEC.
 */
@Injectable()
export class DgraphReferenceResolver {
  private readonly logger = new StructuredLogger(DgraphReferenceResolver.name);

  constructor(
    @InjectRepository(Question)
    private readonly questionRepo: Repository<Question>,
    private readonly contentServiceClient: ContentServiceClient,
    private readonly dgraph: DgraphClient,
  ) {}

  /**
   * Resolve topic thành `TopicRef` đầy đủ.
   *
   * Nguồn (theo thứ tự ưu tiên):
   * 1. content-service qua `ContentServiceClient` (ADR-012) — nguồn chuẩn.
   * 2. Node Topic đã có trong Dgraph (do `TopicSyncConsumer` sync trước) —
   *    fallback khi content-service không trả được (403 vì endpoint topics
   *    yêu cầu JWT, hoặc service down).
   * 3. Placeholder (`name = slug = topicId`) — CHỈ khi Dgraph xác nhận node
   *    Topic chưa tồn tại. Khi đó upsert tạo node mới nên không ghi đè gì;
   *    `TopicSyncConsumer` sẽ điền dữ liệu thật sau.
   *
   * Nếu không tra được Dgraph (lỗi mạng/timeout) thì KHÔNG biết node có tồn
   * tại hay không ⇒ throw để consumer release claim và retry. Gửi placeholder
   * trong trường hợp này sẽ ghi đè tên/slug/createdAt của topic thật thành UUID.
   */
  async resolveTopic(topicId: string): Promise<TopicRef> {
    const now = new Date().toISOString();

    const topic = await this.fetchTopic(topicId);
    if (topic) {
      return this.toTopicRef(topic, now);
    }

    const dgraphTopic = await this.fetchTopicFromDgraph(topicId);
    if (dgraphTopic) {
      this.logger.debug(`Topic ${topicId} resolved from Dgraph cache`);
      // Giữ nguyên timestamp của node đã có trong Dgraph: `addTopic`/
      // `addQuestion` với `upsert: true` sẽ GHI ĐÈ `createdAt`/`updatedAt`
      // của node Topic. Nếu mỗi lần sync câu hỏi lại gán `now`, thời gian
      // tạo topic trong read-model sẽ bị "trôi" theo thời gian sync câu hỏi.
      return {
        id: dgraphTopic.id,
        name: dgraphTopic.name ?? topicId,
        slug: dgraphTopic.slug ?? topicId,
        description: dgraphTopic.description,
        level: dgraphTopic.level,
        createdAt: dgraphTopic.createdAt ?? now,
        updatedAt: dgraphTopic.updatedAt ?? now,
      };
    }

    this.logger.warn(
      `Topic ${topicId} not in content-service and absent from Dgraph — creating placeholder node`,
    );
    return {
      id: topicId,
      name: topicId,
      slug: topicId,
      createdAt: now,
      updatedAt: now,
    };
  }

  /**
   * Resolve danh sách prerequisite thành `QuestionRef` đầy đủ.
   *
   * Nguồn: PostgreSQL của chính `exam-suite` (cùng service, cùng DB ⇒ không
   * vi phạm service-boundary vì không có FK sang DB khác).
   *
   * Prerequisite không tồn tại trong PostgreSQL (xoá cứng, hoặc id sai) ⇒
   * **bỏ qua edge** thay vì làm hỏng cả mutation của câu hỏi hiện tại.
   *
   * Mỗi prerequisite mang topic CỦA CHÍNH NÓ: nested ref với `upsert: true`
   * ghi đè edge `topic` của node prerequisite, nên gán topic của câu hỏi đang
   * sync sẽ "chuyển" prerequisite sang topic khác.
   *
   * @param topicRef topic của câu hỏi đang sync — tái dùng khi prerequisite
   *   cùng topic để khỏi resolve lại.
   */
  async resolvePrerequisites(
    prerequisiteIds: string[] | undefined,
    topicRef: TopicRef,
  ): Promise<QuestionRef[]> {
    if (!prerequisiteIds || prerequisiteIds.length === 0) {
      return [];
    }

    const rows = await this.questionRepo.find({
      where: { id: In(prerequisiteIds) },
    });

    const byId = new Map(rows.map((q) => [q.id, q]));
    const refs: QuestionRef[] = [];
    const topicCache = new Map<string, TopicRef>([[topicRef.id, topicRef]]);

    for (const id of prerequisiteIds) {
      const row = byId.get(id);
      if (!row) {
        this.logger.warn(
          `Prerequisite ${id} not found in PostgreSQL — skipping edge`,
        );
        continue;
      }
      const ownTopicId = row.topicId ?? topicRef.id;
      let ownTopic = topicCache.get(ownTopicId);
      if (!ownTopic) {
        ownTopic = await this.resolveTopic(ownTopicId);
        topicCache.set(ownTopicId, ownTopic);
      }
      refs.push(this.toQuestionRef(row, ownTopic));
    }

    return refs;
  }

  private async fetchTopic(topicId: string): Promise<Topic | null> {
    try {
      return await this.contentServiceClient.getTopic(topicId);
    } catch (err) {
      this.logger.warn(
        `Failed to fetch topic ${topicId} from content-service: ${(err as Error).message}`,
      );
      return null;
    }
  }

  /**
   * Lấy node Topic đã có trong Dgraph (read-side cache do TopicSyncConsumer
   * ghi). Dùng làm fallback khi content-service không trả được topic.
   *
   * Trả `null` nghĩa là Dgraph XÁC NHẬN không có node. Lỗi truy vấn được ném
   * ra ngoài (không nuốt thành `null`) — xem `resolveTopic`.
   */
  private async fetchTopicFromDgraph(topicId: string): Promise<{
    id: string;
    name?: string;
    slug?: string;
    description?: string;
    level?: number;
    createdAt?: string;
    updatedAt?: string;
  } | null> {
    try {
      const data = await this.dgraph.query<{
        getTopic?: {
          id: string;
          name?: string;
          slug?: string;
          description?: string;
          level?: number;
          createdAt?: string;
          updatedAt?: string;
        };
      }>(GET_TOPIC_BY_ID_QUERY, { id: topicId });
      return data.getTopic ?? null;
    } catch (err) {
      this.logger.warn(
        `Failed to fetch topic ${topicId} from Dgraph — aborting sync so it can be retried: ${(err as Error).message}`,
      );
      throw err;
    }
  }

  private toTopicRef(topic: Topic, fallbackNow: string): TopicRef {
    return {
      id: topic.id,
      name: topic.name ?? topic.id,
      slug: topic.slug ?? topic.id,
      description: topic.description,
      level: topic.level,
      createdAt: topic.createdAt ?? fallbackNow,
      updatedAt: topic.updatedAt ?? fallbackNow,
    };
  }

  private toQuestionRef(row: Question, topicRef: TopicRef): QuestionRef {
    return {
      id: row.id,
      questionText: row.questionText,
      questionType: toDgraphQuestionType(row.questionType) ?? 'MULTIPLE_CHOICE',
      difficulty: toDgraphDifficulty(row.difficulty) ?? 'MEDIUM',
      points: row.points,
      createdBy: row.createdBy,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      topic: topicRef,
    };
  }
}
