import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { GradeExamDto } from './grade-exam.dto';

describe('GradeExamDto.manualScores validation', () => {
  const errorsFor = async (manualScores: unknown) =>
    validate(plainToInstance(GradeExamDto, { manualScores }));

  it.each([
    ['không có manualScores', undefined],
    ['map rỗng', {}],
    ['điểm hợp lệ', { q1: { score: 7, feedback: 'ok' } }],
    ['điểm 0', { q1: { score: 0 } }],
    ['điểm thập phân', { q1: { score: 2.5 } }],
  ])('should_pass_When_%s', async (_label, manualScores) => {
    expect(await errorsFor(manualScores)).toHaveLength(0);
  });

  it.each([
    ['score là chuỗi', { q1: { score: 'abc' } }],
    ['score là chuỗi số', { q1: { score: '7' } }],
    ['score âm', { q1: { score: -1 } }],
    ['thiếu score', { q1: { feedback: 'x' } }],
    ['score null', { q1: { score: null } }],
    ['phần tử không phải object', { q1: 7 }],
    ['feedback không phải string', { q1: { score: 1, feedback: 42 } }],
    ['một phần tử sai giữa các phần tử đúng', { q1: { score: 1 }, q2: { score: 'x' } }],
  ])('should_fail_When_%s', async (_label, manualScores) => {
    const errors = await errorsFor(manualScores);
    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('manualScores');
  });
});
