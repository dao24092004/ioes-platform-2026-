/**
 * GraphQL queries/mutations cho Topic sync sang Dgraph (ADR-012).
 *
 * Lưu ý về Dgraph v25:
 * - `Topic.id` khai báo là `String! @id` → id là external id (UUID từ
 *   content-service), và Dgraph mới sinh tham số `upsert: Boolean` cho
 *   `addTopic`.
 * - `AddTopicInput` yêu cầu `createdAt`/`updatedAt` (DateTime!) — bắt buộc.
 * - `deleteTopic(filter:)` nhận `TopicFilter`, trong đó `id` là
 *   `StringHashFilter` nên phải dùng `{ id: { eq: $id } }`.
 * - `Topic` không có field `isActive` → không được filter theo nó.
 */

export const UPSERT_TOPIC_MUTATION = `
  mutation UpsertTopic($input: AddTopicInput!) {
    addTopic(input: [$input], upsert: true) {
      topic {
        id
        name
        slug
        description
        level
        parentTopic {
          id
        }
      }
    }
  }
`;

export const DELETE_TOPIC_MUTATION = `
  mutation DeleteTopic($id: String!) {
    deleteTopic(filter: { id: { eq: $id } }) {
      msg
      numUids
    }
  }
`;

export const LIST_TOPICS_QUERY = `
  query ListTopics {
    queryTopic(order: { asc: level }) {
      id
      name
      slug
      description
      level
      parentTopic {
        id
      }
      subTopics {
        id
        name
        slug
      }
    }
  }
`;

export const GET_TOPIC_QUERY = `
  query GetTopic($id: String!) {
    getTopic(id: $id) {
      id
      name
      slug
      description
      level
      parentTopic {
        id
        name
      }
      subTopics {
        id
        name
        slug
      }
    }
  }
`;

/**
 * Kiểm tra node Topic đã tồn tại trong Dgraph chưa.
 *
 * Cần cho `TopicSyncConsumer`: nested `parentTopic: { id }` chỉ hợp lệ khi
 * node cha ĐÃ tồn tại. Nếu chưa, Dgraph v25 cố tạo implicit node ⇒ bắt buộc
 * `name`/`slug`/`createdAt`/`updatedAt` ⇒ mutation bị reject với
 * "type Topic requires a value for field name".
 */
export const TOPIC_EXISTS_QUERY = `
  query TopicExists($id: String!) {
    queryTopic(filter: { id: { eq: $id } }, first: 1) {
      id
    }
  }
`;

/**
 * Gắn edge `parentTopic` cho mọi topic con đang chờ topic `$id`.
 *
 * Topic con sync trước topic cha thì không gắn được edge (cha chưa tồn tại) —
 * chỉ lưu `parentTopicId`. Chạy mutation này ngay sau khi upsert topic `$id`
 * để "vá" các con đó. Idempotent: con đã có edge thì set lại cùng giá trị.
 */
export const LINK_CHILD_TOPICS_MUTATION = `
  mutation LinkChildTopics($id: String!) {
    updateTopic(
      input: { filter: { parentTopicId: { eq: $id } }, set: { parentTopic: { id: $id } } }
    ) {
      numUids
    }
  }
`;

/**
 * Lấy node Topic theo external id (dùng `getTopic`, không cần filter).
 *
 * Dùng làm fallback cho `DgraphReferenceResolver`: khi content-service không
 * trả được topic (403 vì endpoint topics yêu cầu JWT, hoặc service down) thì
 * topic có thể **đã** tồn tại trong Dgraph do `TopicSyncConsumer` sync trước.
 */
export const GET_TOPIC_BY_ID_QUERY = `
  query GetTopicById($id: String!) {
    getTopic(id: $id) {
      id
      name
      slug
      description
      level
      createdAt
      updatedAt
    }
  }
`;
