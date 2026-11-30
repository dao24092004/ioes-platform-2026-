package com.ioes.content.domain.event;

import com.ioes.common.constant.KafkaTopics;
import com.ioes.common.event.DomainEvent;
import com.ioes.content.domain.model.Topic;
import lombok.Builder;

import java.util.UUID;

@Builder
public record TopicCreatedEvent(UUID id, String name, String slug, String description,
                                UUID parentTopicId, Integer level) implements DomainEvent {

    @Override
    public String aggregateId() {
        return id.toString();
    }

    @Override
    public String aggregateType() {
        return "Topic";
    }

    @Override
    public String eventType() {
        return "TopicCreated";
    }

    @Override
    public String topic() {
        return KafkaTopics.TOPIC_CREATED;
    }

    public static TopicCreatedEvent from(Topic topic) {
        return new TopicCreatedEvent(
                topic.getId(),
                topic.getName(),
                topic.getSlug(),
                topic.getDescription(),
                topic.getParentTopic() != null ? topic.getParentTopic().getId() : null,
                topic.getLevel());
    }
}
