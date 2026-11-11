import {
  toDgraphDifficulty,
  toDgraphQuestionType,
} from './dgraph-enum.mapper';
import { Difficulty, QuestionType } from '@ioes/common-node';

describe('Dgraph enum mapper', () => {
  describe('toDgraphQuestionType()', () => {
    it('should_mapAllQuestionTypes_When_enumValues', () => {
      expect(toDgraphQuestionType(QuestionType.MULTIPLE_CHOICE)).toBe(
        'MULTIPLE_CHOICE',
      );
      expect(toDgraphQuestionType(QuestionType.MULTIPLE_SELECT)).toBe(
        'MULTIPLE_SELECT',
      );
      expect(toDgraphQuestionType(QuestionType.TRUE_FALSE)).toBe('TRUE_FALSE');
      expect(toDgraphQuestionType(QuestionType.SHORT_ANSWER)).toBe(
        'SHORT_ANSWER',
      );
      expect(toDgraphQuestionType(QuestionType.ESSAY)).toBe('ESSAY');
      expect(toDgraphQuestionType(QuestionType.CODING)).toBe('CODING');
    });

    it('should_returnUppercase_When_lowercaseInput', () => {
      expect(toDgraphQuestionType('multiple_choice')).toBe('MULTIPLE_CHOICE');
      expect(toDgraphQuestionType('true_false')).toBe('TRUE_FALSE');
    });

    it('should_returnUndefined_When_valueIsUndefined', () => {
      expect(toDgraphQuestionType(undefined)).toBeUndefined();
    });

    it('should_returnUndefined_When_valueIsNull', () => {
      expect(toDgraphQuestionType(null)).toBeUndefined();
    });

    it('should_returnUndefined_When_valueIsEmptyString', () => {
      expect(toDgraphQuestionType('')).toBeUndefined();
    });

    it('should_returnUndefined_When_valueIsNotInEnum', () => {
      expect(toDgraphQuestionType('UNKNOWN_TYPE')).toBeUndefined();
    });

    it('should_notReturnLowercase_When_enumValueUsed', () => {
      const mapped = toDgraphQuestionType(QuestionType.CODING);
      expect(mapped).not.toBe(QuestionType.CODING);
    });
  });

  describe('toDgraphDifficulty()', () => {
    it('should_mapAllDifficulties_When_enumValues', () => {
      expect(toDgraphDifficulty(Difficulty.VERY_EASY)).toBe('VERY_EASY');
      expect(toDgraphDifficulty(Difficulty.EASY)).toBe('EASY');
      expect(toDgraphDifficulty(Difficulty.MEDIUM)).toBe('MEDIUM');
      expect(toDgraphDifficulty(Difficulty.HARD)).toBe('HARD');
      expect(toDgraphDifficulty(Difficulty.VERY_HARD)).toBe('VERY_HARD');
    });

    it('should_returnUppercase_When_lowercaseInput', () => {
      expect(toDgraphDifficulty('very_easy')).toBe('VERY_EASY');
      expect(toDgraphDifficulty('very_hard')).toBe('VERY_HARD');
    });

    it('should_returnUndefined_When_valueIsUndefined', () => {
      expect(toDgraphDifficulty(undefined)).toBeUndefined();
    });

    it('should_returnUndefined_When_valueIsNull', () => {
      expect(toDgraphDifficulty(null)).toBeUndefined();
    });

    it('should_returnUndefined_When_valueIsEmptyString', () => {
      expect(toDgraphDifficulty('')).toBeUndefined();
    });

    it('should_returnUndefined_When_valueIsNotInEnum', () => {
      expect(toDgraphDifficulty('IMPOSSIBLE')).toBeUndefined();
    });

    it('should_notReturnLowercase_When_enumValueUsed', () => {
      const mapped = toDgraphDifficulty(Difficulty.MEDIUM);
      expect(mapped).not.toBe(Difficulty.MEDIUM);
    });
  });
});
