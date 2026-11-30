import {
  registerDecorator,
  ValidationOptions,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';

/**
 * Validate `manualScores`: map questionId → `{ score, feedback? }`.
 *
 * `@IsObject()` chỉ kiểm tra lớp ngoài, còn `@ValidateNested` không dùng được
 * cho `Record<string, ...>`. Thiếu kiểm tra này thì `score: "abc"` lọt vào
 * service ⇒ `Math.min("abc", points)` = NaN ⇒ tổng điểm của attempt = NaN
 * (Postgres `decimal` chấp nhận NaN) và event ExamGraded mang NaN.
 *
 * Rules mỗi phần tử:
 * - là plain object
 * - `score` là number hữu hạn, >= 0 (trần là `question.points`, service clamp)
 * - `feedback` nếu có phải là string
 */
@ValidatorConstraint({ name: 'IsManualScores', async: false })
export class ManualScoresConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (value === undefined || value === null) return true;
    if (typeof value !== 'object' || Array.isArray(value)) return false;

    return Object.values(value as Record<string, unknown>).every((entry) => {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
        return false;
      }
      const { score, feedback } = entry as { score?: unknown; feedback?: unknown };
      if (typeof score !== 'number' || !Number.isFinite(score) || score < 0) {
        return false;
      }
      return feedback === undefined || typeof feedback === 'string';
    });
  }

  defaultMessage(): string {
    return 'manualScores must map questionId to { score: finite number >= 0, feedback?: string }';
  }
}

export function IsManualScores(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: ManualScoresConstraint,
    });
  };
}
