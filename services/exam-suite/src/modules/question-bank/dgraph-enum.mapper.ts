import { Difficulty, QuestionType } from '@ioes/common-node';

/**
 * Mapping enum giữa PostgreSQL và Dgraph.
 *
 * PostgreSQL dùng enum lowercase (`question_type = 'multiple_choice'`,
 * `difficulty = 1..5` -> tên lowercase) — xem
 * `database/migrations/exam-service/V1__init_schema.sql`.
 *
 * Dgraph GraphQL schema dùng enum UPPERCASE (`QuestionType`, `Difficulty`) —
 * xem `database/schemas/dgraph/question-bank-schema.graphql`.
 *
 * Gửi lowercase sang Dgraph sẽ bị reject:
 *   `Expected type Difficulty!, found "medium". Did you mean the enum value MEDIUM?`
 *
 * Vì vậy mọi payload gửi sang Dgraph đều phải normalize sang UPPERCASE.
 */

/** Enum QuestionType của PostgreSQL -> enum QuestionType của Dgraph. */
const QUESTION_TYPE_MAP: Record<string, string> = {
  [QuestionType.MULTIPLE_CHOICE]: 'MULTIPLE_CHOICE',
  [QuestionType.MULTIPLE_SELECT]: 'MULTIPLE_SELECT',
  [QuestionType.TRUE_FALSE]: 'TRUE_FALSE',
  [QuestionType.SHORT_ANSWER]: 'SHORT_ANSWER',
  [QuestionType.ESSAY]: 'ESSAY',
  [QuestionType.CODING]: 'CODING',
};

/** Enum Difficulty của PostgreSQL -> enum Difficulty của Dgraph. */
const DIFFICULTY_MAP: Record<string, string> = {
  [Difficulty.VERY_EASY]: 'VERY_EASY',
  [Difficulty.EASY]: 'EASY',
  [Difficulty.MEDIUM]: 'MEDIUM',
  [Difficulty.HARD]: 'HARD',
  [Difficulty.VERY_HARD]: 'VERY_HARD',
};

/**
 * Chuyển QuestionType sang giá trị Dgraph chấp nhận.
 * Trả về `undefined` nếu giá trị không nằm trong enum hợp lệ.
 */
export function toDgraphQuestionType(
  value: QuestionType | string | undefined | null,
): string | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  return QUESTION_TYPE_MAP[value];
}

/**
 * Chuyển Difficulty sang giá trị Dgraph chấp nhận.
 * Trả về `undefined` nếu giá trị không nằm trong enum hợp lệ.
 */
export function toDgraphDifficulty(
  value: Difficulty | string | undefined | null,
): string | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  return DIFFICULTY_MAP[value];
}
