#!/usr/bin/env node
/**
 * Nạp dataset benchmark vào CẢ HAI engine để so sánh công bằng:
 *   - PostgreSQL: database `ioes_bench` (source-of-truth)
 *   - Dgraph: instance benchmark `http://localhost:18180/graphql` (read-side)
 *
 * ## Nguyên tắc công bằng
 *
 * 1. **Cùng một dataset** — nguồn duy nhất: file JSONL do
 *    `generate-benchmark-dataset.mjs` sinh (seed cố định ⇒ tái lập được).
 * 2. **Cùng mức index** — PostgreSQL có GIN/B-tree tương đương `@search` của
 *    Dgraph (xem `bench-postgres-schema.sql`).
 * 3. **Đo cả write path** — nếu chỉ đo read mà bỏ qua chi phí đồng bộ
 *    (Postgres → Kafka → Dgraph), kết luận sẽ thiên lệch. Benchmark báo cáo
 *    riêng thời gian nạp của mỗi engine.
 * 4. **Không chạm dữ liệu production** — Dgraph production (18081) và
 *    `ioes_exam` không bị đụng tới.
 *
 * ## Dùng
 *
 * ```bash
 * node tests/load-data/load-benchmark-dataset.mjs \
 *   --dataset /tmp/ioes-bench \
 *   --pg-database ioes_bench \
 *   --dgraph-url http://localhost:18180/graphql
 * ```
 */

import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";

// ---------------------------------------------------------------------------

const args = {
  dataset: "/tmp/ioes-bench",
  "pg-host": "localhost",
  "pg-port": 5432,
  "pg-user": "ioes",
  "pg-password": "ioes",
  "pg-database": "ioes_bench",
  "dgraph-url": "http://localhost:18180/graphql",
  "batch-size": 500,
};

for (let i = 2; i < process.argv.length; i += 2) {
  const key = process.argv[i].replace(/^--/, "");
  if (key in args) args[key] = process.argv[i + 1];
}

const log = (...args) => process.stdout.write(`${args.join(" ")}\n`);

async function readJsonl(path) {
  const rows = [];
  const rl = createInterface({
    input: createReadStream(path),
    crlfDelay: Infinity,
  });
  for await (const line of rl) {
    if (line.trim()) rows.push(JSON.parse(line));
  }
  return rows;
}

// ---------------------------------------------------------------------------
// ID mapping: dataset dùng string id (`bench-q-0000000`) nhưng PostgreSQL
// cần uuid. Ta dùng uuid **deterministic** (uuid v5-like từ md5) để giữ
// quan hệ tham chiếu giữa hai engine, và vẫn tra cứu được từ id gốc.
// ---------------------------------------------------------------------------

import { createHash } from "node:crypto";
import { createRequire } from "node:module";

// `pg` không nằm ở root workspace (root package.json không thuộc pnpm-workspace),
// nên resolve từ `services/exam-suite` — nơi đã có sẵn dependency `pg@^8.11.5`.
const require = createRequire(new URL("../../services/exam-suite/package.json", import.meta.url));
const pg = require("pg");

const UUID_NAMESPACE = "6ba7b811-9dad-11d1-80b4-00c04fd430c8";

function toUuid(str) {
  const hash = createHash("md5").update(`${UUID_NAMESPACE}:${str}`).digest("hex");
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    `5${hash.slice(13, 16)}`,
    ((parseInt(hash.slice(16, 17), 16) & 0x3) | 0x8).toString(16) + hash.slice(17, 20),
    hash.slice(20, 32),
  ].join("-");
}

// ---------------------------------------------------------------------------
// PostgreSQL loader
// ---------------------------------------------------------------------------

async function loadPostgres(topics, skills, questions) {
  const client = new pg.Client({
    host: args["pg-host"],
    port: Number(args["pg-port"]),
    user: args["pg-user"],
    password: args["pg-password"],
    database: args["pg-database"],
  });
  await client.connect();

  // DDL
  const ddl = await readFile(new URL("./bench-postgres-schema.sql", import.meta.url), "utf8");
  await client.query(ddl);

  // Reset (idempotent cho nhiều lần chạy)
  await client.query(
    "TRUNCATE bench_question_skills, bench_questions, bench_skills, bench_topics CASCADE;",
  );
  await client.query("ANALYZE");

  const t0 = Date.now();

  // --- Topics (2 lượt: không phụ thuộc, rồi cập nhật parent) ---
  {
    const values = [];
    const params = [];
    let i = 1;
    for (const t of topics) {
      values.push(`($${i++}, $${i++}, $${i++}, $${i++}, $${i++}, $${i++})`);
      params.push(toUuid(t.id), t.name, t.slug, t.description, t.level);
      params.push(t.parentTopicId ? toUuid(t.parentTopicId) : null);
    }
    await client.query(
      `INSERT INTO bench_topics (id, name, slug, description, level, parent_topic_id)
       VALUES ${values.join(",")} ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name, slug = EXCLUDED.slug,
         description = EXCLUDED.description, level = EXCLUDED.level,
         parent_topic_id = EXCLUDED.parent_topic_id`,
      params,
    );
  }

  // --- Skills ---
  {
    const values = [];
    const params = [];
    let i = 1;
    for (const s of skills) {
      values.push(`($${i++}, $${i++}, $${i++}, $${i++})`);
      params.push(toUuid(s.id), s.name, s.slug, s.description);
    }
    await client.query(
      `INSERT INTO bench_skills (id, name, slug, description)
       VALUES ${values.join(",")} ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name, slug = EXCLUDED.slug, description = EXCLUDED.description`,
      params,
    );
  }

  // --- Questions (COPY-like: batch insert) ---
  const batchSize = Number(args["batch-size"]);
  for (let start = 0; start < questions.length; start += batchSize) {
    const batch = questions.slice(start, start + batchSize);
    const values = [];
    const params = [];
    let i = 1;
    for (const q of batch) {
      values.push(
        `($${i++}, $${i++}, $${i++}, $${i++}, $${i++}, $${i++}, $${i++}, $${i++}, $${i++}, $${i++}, $${i++}, $${i++}, $${i++}, $${i++}, $${i++}, $${i++}, $${i++}, $${i++}, $${i++})`,
      );
      params.push(
        toUuid(q.id),
        q.questionText,
        q.explanation,
        q.hint,
        q.questionType,
        q.difficulty,
        q.language,
        q.points,
        q.estimatedTimeSeconds,
        q.tags,
        toUuid(q.topicId),
        q.requiresSkills.map(toUuid),
        q.prerequisites.map(toUuid),
        q.similarTo.map(toUuid),
        q.createdBy,
        q.updatedBy,
        q.publishedAt,
        q.createdAt,
      );
      params.push(q.updatedAt);
    }
    await client.query(
      `INSERT INTO bench_questions (
         id, question_text, explanation, hint, question_type, difficulty, language,
         points, estimated_time_seconds, tags, topic_id, skill_ids, prerequisites,
         similar_to, created_by, updated_by, published_at, created_at, updated_at)
       VALUES ${values.join(",")}
       ON CONFLICT (id) DO UPDATE SET
         question_text = EXCLUDED.question_text,
         explanation = EXCLUDED.explanation,
         hint = EXCLUDED.hint,
         question_type = EXCLUDED.question_type,
         difficulty = EXCLUDED.difficulty,
         language = EXCLUDED.language,
         points = EXCLUDED.points,
         tags = EXCLUDED.tags,
         topic_id = EXCLUDED.topic_id,
         skill_ids = EXCLUDED.skill_ids,
         prerequisites = EXCLUDED.prerequisites,
         similar_to = EXCLUDED.similar_to,
         updated_at = EXCLUDED.updated_at`,
      params,
    );
  }

  // --- Question ↔ Skill ---
  await client.query(
    `INSERT INTO bench_question_skills (question_id, skill_id)
     SELECT q.id, s.skill_id
     FROM bench_questions q, LATERAL unnest(q.skill_ids) AS s(skill_id)
     ON CONFLICT DO NOTHING`,
  );

  await client.query("ANALYZE bench_questions;");
  await client.query("ANALYZE bench_topics;");
  await client.query("ANALYZE bench_skills;");

  const counts = await client.query(`
    SELECT
      (SELECT count(*) FROM bench_questions) AS questions,
      (SELECT count(*) FROM bench_topics)   AS topics,
      (SELECT count(*) FROM bench_skills)    AS skills,
      (SELECT count(*) FROM bench_question_skills) AS edges
  `);
  await client.end();

  return { ms: Date.now() - t0, counts: counts.rows[0] };
}

// ---------------------------------------------------------------------------
// Dgraph loader
// ---------------------------------------------------------------------------

async function dgraphMutate(url, query, variables) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json();
  if (body.errors) {
    throw new Error(`Dgraph error: ${JSON.stringify(body.errors).slice(0, 800)}`);
  }
  return body.data;
}

async function loadDgraph(topics, skills, questions) {
  const t0 = Date.now();
  const batchSize = Number(args["batch-size"]);

  // --- Reset trước khi nạp ---
  // ⚠️ Bắt buộc: `addQuestion(upsert: true)` chỉ **ghi đè** node có id trùng,
  // KHÔNG xóa node cũ. Nạp dataset 20k lên dataset 50k sẽ để lại 30k node
  // rác ⇒ count lệch ⇒ benchmark sai. Phải `drop_all` trước mỗi lần nạp.
  //
  // ⚠️ `drop_all` xóa **cả GraphQL schema** ⇒ phải deploy lại schema sau đó.
  const adminUrl = args["dgraph-url"].replace(/\/graphql$/, "");
  const resetRes = await fetch(`${adminUrl}/alter`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ drop_all: true }),
  });
  if (!resetRes.ok) {
    throw new Error(`Dgraph drop_all thất bại: HTTP ${resetRes.status}`);
  }
  // Dgraph cần thời gian để áp dụng drop_all
  await new Promise((r) => setTimeout(r, 2000));

  // Deploy lại schema (dùng **đúng** schema mà production đang dùng)
  const schemaPath =
    process.env.DGRAPH_SCHEMA_PATH ?? "database/schemas/dgraph/question-bank-schema.graphql";
  const schema = await readFile(schemaPath, "utf8");
  const schemaRes = await fetch(`${adminUrl}/admin/schema`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: schema,
  });
  if (!schemaRes.ok) {
    throw new Error(`Deploy schema thất bại: HTTP ${schemaRes.status}`);
  }
  await new Promise((r) => setTimeout(r, 1500));

  // --- Topics ---
  const ADD_TOPIC = `
    mutation AddTopic($input: [AddTopicInput!]!) {
      addTopic(input: $input, upsert: true) { numUids }
    }`;
  for (let start = 0; start < topics.length; start += batchSize) {
    const batch = topics.slice(start, start + batchSize);
    const input = batch.map((t) => ({
      id: t.id,
      name: t.name,
      slug: t.slug,
      description: t.description,
      level: t.level,
      // Tham chiếu parent bằng `@id` upsert: nếu parent chưa tồn tại, Dgraph tạo
      // node stub với id đó; batch cha sau sẽ upsert đè lên để điền field.
      ...(t.parentTopicId ? { parentTopic: { id: t.parentTopicId } } : {}),
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    }));
    await dgraphMutate(args["dgraph-url"], ADD_TOPIC, { input });
  }

  // --- Skills ---
  const ADD_SKILL = `
    mutation AddSkill($input: [AddSkillInput!]!) {
      addSkill(input: $input, upsert: true) { numUids }
    }`;
  for (let start = 0; start < skills.length; start += batchSize) {
    const batch = skills.slice(start, start + batchSize);
    await dgraphMutate(args["dgraph-url"], ADD_SKILL, {
      input: batch.map((s) => ({
        id: s.id,
        name: s.name,
        slug: s.slug,
        description: s.description,
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
      })),
    });
  }

  // --- Questions ---
  const ADD_QUESTION = `
    mutation AddQuestion($input: [AddQuestionInput!]!) {
      addQuestion(input: $input, upsert: true) { numUids }
    }`;
  for (let start = 0; start < questions.length; start += batchSize) {
    const batch = questions.slice(start, start + batchSize);
    const input = batch.map((q) => ({
      id: q.id,
      questionText: q.questionText,
      explanation: q.explanation,
      hint: q.hint,
      questionType: q.questionType,
      difficulty: q.difficulty,
      language: q.language,
      points: q.points,
      estimatedTimeSeconds: q.estimatedTimeSeconds,
      tags: q.tags,
      topicId: q.topicId,
      topic: { id: q.topicId },
      requiresSkills: q.requiresSkills.map((id) => ({ id })),
      prerequisites: q.prerequisites.map((id) => ({ id })),
      similarTo: q.similarTo.map((id) => ({ id })),
      createdBy: q.createdBy,
      updatedBy: q.updatedBy,
      createdAt: q.createdAt,
      updatedAt: q.updatedAt,
      publishedAt: q.publishedAt,
    }));
    await dgraphMutate(args["dgraph-url"], ADD_QUESTION, { input });
  }

  const res = await dgraphMutate(
    args["dgraph-url"],
    `{
       aggregateQuestion { count }
       aggregateTopic { count }
       aggregateSkill { count }
     }`,
  );

  // Dgraph v25 trả về `aggregateQuestion` dạng **object** khi không có filter
  // (có filter thì mới là mảng 1 phần tử). Chuẩn hoá cả hai trường hợp.
  const countOf = (v) => (Array.isArray(v) ? (v[0]?.count ?? 0) : (v?.count ?? 0));

  return {
    ms: Date.now() - t0,
    counts: {
      questions: countOf(res.aggregateQuestion),
      topics: countOf(res.aggregateTopic),
      skills: countOf(res.aggregateSkill),
    },
  };
}

// ---------------------------------------------------------------------------

async function main() {
  log("📂 Đọc dataset…");
  const [topics, skills, questions] = await Promise.all([
    readJsonl(`${args.dataset}/topics.jsonl`),
    readJsonl(`${args.dataset}/skills.jsonl`),
    readJsonl(`${args.dataset}/questions.jsonl`),
  ]);
  log(`   topics=${topics.length} skills=${skills.length} questions=${questions.length}`);

  log("🐘 Nạp PostgreSQL (ioes_bench)…");
  const pgResult = await loadPostgres(topics, skills, questions);
  log(`   ✅ ${pgResult.ms} ms — ${JSON.stringify(pgResult.counts)}`);

  log("🔺 Nạp Dgraph…");
  const dgResult = await loadDgraph(topics, skills, questions);
  log(`   ✅ ${dgResult.ms} ms — ${JSON.stringify(dgResult.counts)}`);

  log("");
  log("📊 Kết quả nạp:");
  log(
    JSON.stringify(
      {
        dataset: { topics: topics.length, skills: skills.length, questions: questions.length },
        postgres: { ms: pgResult.ms, counts: pgResult.counts },
        dgraph: { ms: dgResult.ms, counts: dgResult.counts },
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error("❌", err);
  process.exit(1);
});
