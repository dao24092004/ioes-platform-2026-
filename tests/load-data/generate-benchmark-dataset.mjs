#!/usr/bin/env node
/**
 * Sinh dataset benchmark cho so sánh Dgraph (read-side) vs PostgreSQL (SoT).
 *
 * ## Vì sao cần generator riêng
 *
 * Dữ liệu dev hiện tại chỉ có 6 câu hỏi — không đủ để đo latency có ý nghĩa
 * (mọi truy vấn đều hit cache và trả < 1ms, không phân biệt được engine).
 * Bộ sinh dữ liệu này tạo dataset **deterministic** (seed cố định) để:
 *   1. Nạp **cùng một** dữ liệu vào cả Dgraph lẫn PostgreSQL ⇒ so sánh công bằng.
 *   2. Có cấu trúc đồ thị thực tế: cây topic nhiều cấp, skill, cạnh
 *      `prerequisites`/`similarTo` ⇒ đo được lợi thế traversal của Dgraph.
 *
 * ## Dùng
 *
 * ```bash
 * node tests/load-data/generate-benchmark-dataset.mjs --questions 20000 --topics 200 --skills 400 --out /tmp/bench
 * ```
 *
 * Output: `<out>/questions.jsonl`, `<out>/topics.jsonl`, `<out>/skills.jsonl`.
 */

import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const args = {
    questions: 20000,
    topics: 200,
    skills: 400,
    seed: 20261115,
    out: "/tmp/ioes-bench-dataset",
  };
  for (let i = 2; i < argv.length; i += 2) {
    const key = argv[i].replace(/^--/, "");
    const value = argv[i + 1];
    if (key in args)
      args[key] =
        key === "seed" ? Number(value) : Number.isNaN(Number(value)) ? value : Number(value);
  }
  return args;
}

// ---------------------------------------------------------------------------
// PRNG deterministic (mulberry32) — không dùng Math.random để tái lập được
// ---------------------------------------------------------------------------

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Từ vựng — sinh câu hỏi có nghĩa để full-text search không rơi vào trường hợp
// "không có từ khóa" (khi đó index không được dùng và phép so sánh vô nghĩa).
// ---------------------------------------------------------------------------

const SUBJECTS = [
  "Trong lập trình hướng đối tượng",
  "Khi thiết kế cơ sở dữ liệu quan hệ",
  "Trong hệ thống phân tán",
  "Khi triển khai microservice",
  "Trong thuật toán đồ thị",
  "Khi xử lý đồng thời",
  "Trong hệ thống cache phân tán",
  "Khi tối ưu truy vấn",
  "Trong kiến trúc event-driven",
  "Khi xác thực người dùng",
  "Trong mô hình CQRS",
  "Khi quản lý phiên làm việc",
  "Trong hệ thống message broker",
  "Khi triển khai container",
  "Trong giao thức đồng bộ dữ liệu",
];

const CONCEPTS = [
  "transaction",
  "isolation level",
  "index",
  "join",
  "deadlock",
  "cache invalidation",
  "read replica",
  "sharding",
  "leader election",
  "consensus",
  "idempotency",
  "backpressure",
  "circuit breaker",
  "rate limiting",
  "retry với exponential backoff",
  "optimistic locking",
  "pessimistic locking",
  "snapshot isolation",
  "write-ahead log",
  "connection pool",
  "prepared statement",
  "full-text index",
  "trigram index",
  "graph traversal",
  "breadth-first search",
  "depth-first search",
  "shortest path",
  "hotspot",
  "thundering herd",
  "cache stampede",
  "write amplification",
];

const ACTIONS = [
  "được xử lý như thế nào",
  "ảnh hưởng thế nào tới tính nhất quán",
  "cần lưu ý điều gì khi triển khai",
  "khác biệt ra sao so với cách tiếp cận truyền thống",
  "nên chọn trong trường hợp nào",
  "có những hạn chế gì",
  "được đo lường ra sao",
  "so sánh với phương án thay thế thế nào",
];

const QUESTION_TYPES = [
  "MULTIPLE_CHOICE",
  "MULTIPLE_SELECT",
  "TRUE_FALSE",
  "SHORT_ANSWER",
  "ESSAY",
  "CODING",
];
const DIFFICULTIES = ["VERY_EASY", "EASY", "MEDIUM", "HARD", "VERY_HARD"];
const LANGUAGES = ["vi", "en"];
const TAG_POOL = [
  "database",
  "graphql",
  "distributed",
  "performance",
  "index",
  "transaction",
  "cache",
  "kafka",
  "microservice",
  "graphql-mutation",
  "consistency",
];

// ---------------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv);
  const rand = mulberry32(args.seed);
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const randInt = (min, max) => min + Math.floor(rand() * (max - min + 1));

  // --- Topics: cây nhiều cấp ---
  // level 0: 10% | level 1: 30% | level 2: 60%  → phân bố như cây chủ đề thực tế
  const topics = [];
  for (let i = 0; i < args.topics; i += 1) {
    const r = rand();
    const level = r < 0.1 ? 0 : r < 0.4 ? 1 : 2;
    let parentTopicId = null;
    if (level > 0) {
      const candidates = topics.filter((t) => t.level === level - 1);
      if (candidates.length > 0) {
        parentTopicId = candidates[Math.floor(rand() * candidates.length)].id;
      }
    }
    const name = `${pick(SUBJECTS).split(" ").slice(-2).join(" ")} — chủ đề ${i + 1}`;
    topics.push({
      id: `bench-topic-${String(i).padStart(4, "0")}`,
      name,
      slug: `bench-topic-${String(i).padStart(4, "0")}`,
      description: `Mô tả chủ đề ${i + 1} phục vụ benchmark đồ thị.`,
      parentTopicId,
      level,
    });
  }

  // --- Skills ---
  const skills = [];
  for (let i = 0; i < args.skills; i += 1) {
    const concept = pick(CONCEPTS);
    skills.push({
      id: `bench-skill-${String(i).padStart(4, "0")}`,
      name: concept,
      slug: `bench-skill-${String(i).padStart(4, "0")}`,
      description: `Kỹ năng ${concept}`,
    });
  }

  // --- Questions ---
  const questions = [];
  const rootTopics = topics.filter((t) => t.level === 0);
  const leafTopics = topics.filter((t) => t.level === 2);
  const topicPool = leafTopics.length > 0 ? leafTopics : topics;

  for (let i = 0; i < args.questions; i += 1) {
    const subject = pick(SUBJECTS);
    const concept = pick(CONCEPTS);
    const action = pick(ACTIONS);
    const topic = topicPool[Math.floor(rand() * topicPool.length)];

    // 1–3 prerequisite, chỉ tham chiếu câu đã tạo (đảm bảo DAG không có cycle)
    const prerequisiteCount = rand() < 0.35 ? 0 : randInt(1, 3);
    const prerequisites = [];
    for (let k = 0; k < prerequisiteCount && i > 0; k += 1) {
      const back = randInt(1, Math.min(50, i));
      prerequisites.push(`bench-q-${String(i - back).padStart(7, "0")}`);
    }

    // 0–2 similar
    const similarCount = rand() < 0.5 ? 0 : randInt(1, 2);
    const similarTo = [];
    for (let k = 0; k < similarCount && i > 0; k += 1) {
      const back = randInt(1, Math.min(30, i));
      similarTo.push(`bench-q-${String(i - back).padStart(7, "0")}`);
    }

    // 1–3 skill
    const skillCount = randInt(1, 3);
    const requiresSkills = [];
    for (let k = 0; k < skillCount; k += 1) {
      requiresSkills.push(skills[Math.floor(rand() * skills.length)].id);
    }

    // 0–3 tag
    const tagCount = randInt(0, 3);
    const tags = [];
    for (let k = 0; k < tagCount; k += 1) {
      const t = pick(TAG_POOL);
      if (!tags.includes(t)) tags.push(t);
    }

    const createdAt = new Date(Date.UTC(2026, 0, 1) + i * 60000).toISOString();

    questions.push({
      id: `bench-q-${String(i).padStart(7, "0")}`,
      questionText: `${subject}, ${concept} ${action}?`,
      explanation: `Giải thích chi tiết về ${concept} trong ngữ cảnh ${subject.toLowerCase()}.`,
      hint: `Gợi ý: liên quan tới ${concept}.`,
      questionType: pick(QUESTION_TYPES),
      difficulty: pick(DIFFICULTIES),
      language: pick(LANGUAGES),
      points: randInt(1, 10),
      estimatedTimeSeconds: randInt(10, 7200),
      tags,
      topicId: topic.id,
      requiresSkills,
      prerequisites,
      similarTo,
      createdBy: "bench-user",
      updatedBy: "bench-user",
      createdAt,
      updatedAt: createdAt,
      publishedAt: createdAt,
    });
  }

  // --- Ghi file ---
  await mkdir(args.out, { recursive: true });

  const writeJsonl = async (name, rows) => {
    const path = `${args.out}/${name}`;
    const stream = createWriteStream(path);
    for (const row of rows) {
      stream.write(`${JSON.stringify(row)}\n`);
    }
    await new Promise((resolve, reject) => {
      stream.on("finish", resolve);
      stream.on("error", reject);
      stream.end();
    });
    return path;
  };

  await writeJsonl("topics.jsonl", topics);
  await writeJsonl("skills.jsonl", skills);
  await writeJsonl("questions.jsonl", questions);

  const stat = {
    seed: args.seed,
    questions: questions.length,
    topics: topics.length,
    skills: skills.length,
    topicLevels: topics.reduce((acc, t) => {
      acc[t.level] = (acc[t.level] ?? 0) + 1;
      return acc;
    }, {}),
    edgeCounts: {
      prerequisites: questions.reduce((s, q) => s + q.prerequisites.length, 0),
      similarTo: questions.reduce((s, q) => s + q.similarTo.length, 0),
      requiresSkills: questions.reduce((s, q) => s + q.requiresSkills.length, 0),
    },
    out: args.out,
  };

  process.stdout.write(`${JSON.stringify(stat, null, 2)}\n`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
