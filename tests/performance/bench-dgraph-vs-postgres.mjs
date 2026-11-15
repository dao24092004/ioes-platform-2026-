#!/usr/bin/env node
/**
 * Benchmark đọc: Dgraph (GraphQL) vs PostgreSQL (SQL) trên cùng dataset câu hỏi.
 *
 * ## Thiết kế thí nghiệm
 *
 * **Câu hỏi nghiên cứu**: với bài toán "quản lý ngân hàng câu hỏi ôn tập" — truy vấn
 * chủ yếu là *full-text search* + *filter theo chủ đề/độ khó* + *traversal đồ thị
 * kiến thức* (prerequisites / similar / cây chủ đề) — liệu Dgraph (read-side) có
 * cho lợi thế đo được so với PostgreSQL (source-of-truth)?
 *
 * **Công bằng**:
 *   1. Cùng dataset (20 000 câu, 200 chủ đề, 400 kỹ năng) nạp vào cả hai.
 *   2. PostgreSQL có index tương đương `@search` của Dgraph (GIN tsvector, B-tree).
 *   3. Mỗi truy vấn Dgraph được *dịch* sang SQL có cùng ngữ nghĩa (xem `SCENARIOS`).
 *   4. Warmup riêng, rồi đo N lần; báo cáo p50/p95/p99 (không chỉ trung bình).
 *
 * **Cảnh báo kết luận**: đây là benchmark trên **một máy dev**, Dgraph single-alpha
 * (không sharding), PostgreSQL single-node, dataset 20k dòng. Kết quả **không**
 * đại diện cho quy mô production và không nên suy rộng ngoài phạm vi đo.
 *
 * ## Dùng
 *
 * ```bash
 * node tests/performance/bench-dgraph-vs-postgres.mjs \
 *   --pg-port 5433 --pg-database ioes_bench --pg-password ioes_dev_password \
 *   --dgraph-url http://localhost:18180/graphql --iterations 50
 * ```
 */

import { createRequire } from "node:module";

const require = createRequire(new URL("../../services/exam-suite/package.json", import.meta.url));
const pg = require("pg");

import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const args = {
  "pg-host": "localhost",
  "pg-port": "5433",
  "pg-user": "ioes",
  "pg-password": "ioes_dev_password",
  "pg-database": "ioes_bench",
  "dgraph-url": "http://localhost:18180/graphql",
  iterations: "50",
  warmup: "10",
  "out-dir": "tests/performance/reports",
};

for (let i = 2; i < process.argv.length; i += 2) {
  const key = process.argv[i].replace(/^--/, "");
  if (key in args) args[key] = process.argv[i + 1];
}

const ITERATIONS = Number(args.iterations);
const WARMUP = Number(args.warmup);

const log = (...a) => process.stdout.write(`${a.join(" ")}\n`);

// ---------------------------------------------------------------------------
// UUID mapping — phải KHỚP với `load-benchmark-dataset.mjs`
// ---------------------------------------------------------------------------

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
// Thống kê
// ---------------------------------------------------------------------------

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((a, b) => a + b, 0);
  return {
    n: sorted.length,
    min: round(sorted[0]),
    p50: round(percentile(sorted, 50)),
    p95: round(percentile(sorted, 95)),
    p99: round(percentile(sorted, 99)),
    max: round(sorted[sorted.length - 1]),
    mean: round(sum / sorted.length),
    stddev: round(
      Math.sqrt(sorted.reduce((a, b) => a + (b - sum / sorted.length) ** 2, 0) / sorted.length),
    ),
  };
}

const round = (n) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------------------
// Dgraph client
// ---------------------------------------------------------------------------

async function dgraphQuery(query, variables = {}) {
  const res = await fetch(args["dgraph-url"], {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json();
  if (body.errors) {
    throw new Error(`Dgraph error: ${JSON.stringify(body.errors).slice(0, 600)}`);
  }
  return body.data;
}

// ---------------------------------------------------------------------------
// PostgreSQL client
// ---------------------------------------------------------------------------

async function makePgClient() {
  const client = new pg.Client({
    host: args["pg-host"],
    port: Number(args["pg-port"]),
    user: args["pg-user"],
    password: args["pg-password"],
    database: args["pg-database"],
  });
  await client.connect();
  return client;
}

// ---------------------------------------------------------------------------
// SCENARIOS — mỗi scenario gồm: query Dgraph, query PG, và hàm sinh tham số
// ---------------------------------------------------------------------------

/**
 * S1 — Point lookup: lấy 1 câu hỏi theo id.
 * Dgraph: `getQuestion` (1 request, join topic trong cùng request).
 * PG: SELECT ... JOIN topics.
 */
const S1 = {
  id: "S1-point-lookup",
  title: "Point lookup 1 câu hỏi theo id (+ join topic)",
  rationale: "Truy vấn nền của mọi màn hình chi tiết câu hỏi.",
  dgraph: `
    query S1($id: String!) {
      getQuestion(id: $id) {
        id questionText questionType difficulty language points
        topic { id name slug }
        requiresSkills { id name }
      }
    }`,
  pg: (pid) => `
    SELECT q.id, q.question_text, q.question_type, q.difficulty, q.language, q.points,
           t.id AS topic_id, t.name AS topic_name, t.slug AS topic_slug,
           s.id AS skill_id, s.name AS skill_name
    FROM bench_questions q
    JOIN bench_topics t ON t.id = q.topic_id
    LEFT JOIN bench_question_skills qs ON qs.question_id = q.id
    LEFT JOIN bench_skills s ON s.id = qs.skill_id
    WHERE q.id = $1`,
  params: (i) => ({ id: `bench-q-${String(i * 7).padStart(7, "0")}` }),
  pgParams: (i) => [toUuid(`bench-q-${String(i * 7).padStart(7, "0")}`)],
};

/**
 * S2 — Full-text search: tìm theo từ khoá, lấy top 20.
 *
 * ## Căn chỉnh ngữ nghĩa giữa 2 engine (quan trọng cho tính công bằng)
 *
 * | | Dgraph | PostgreSQL |
 * |---|---|---|
 * | toán tử | `anyoftext` = **OR** giữa các từ | `to_tsquery('simple', 'a | b')` = OR |
 * | stemming | không stem | `'simple'` = không stem |
 * | stopword | không loại | `'simple'` = không loại |
 * | cách viết | `questionText: { anyoftext: $q }` | `to_tsvector('simple', question_text) @@ to_tsquery('simple', $1)` |
 *
 * ⚠️ **Bẫy đã gặp**: `default_text_search_config` của container là `english`
 * (stem + stopword). Nếu viết `question_text @@ websearch_to_tsquery(...)` mà
 * index được dựng trên `to_tsvector('simple', question_text)` thì Postgres
 * **không match được index** ⇒ rơi về `Parallel Seq Scan` (83ms thay vì 0.3ms).
 * ⇒ Phải ghi rõ `to_tsvector('simple', ...)` ở **cả** vế index lẫn vế WHERE.
 */
const S2 = {
  id: "S2-fulltext-search",
  title: "Full-text search từ khoá (OR), top-20 kèm tổng số",
  rationale: "Tìm kiếm trong ngân hàng câu hỏi — thao tác phổ biến nhất.",
  dgraph: `
    query S2($q: String!, $limit: Int!) {
      queryQuestion(filter: { questionText: { anyoftext: $q } }, first: $limit) {
        id questionText difficulty topic { name }
      }
      aggregateQuestion(filter: { questionText: { anyoftext: $q } }) { count }
    }`,
  pg: () => `
    WITH q AS (
      SELECT to_tsquery('simple', $1) AS tsq
    ), matched AS (
      SELECT q2.id, q2.question_text, q2.difficulty, q2.created_at, t.name AS topic_name
      FROM bench_questions q2
      CROSS JOIN q
      JOIN bench_topics t ON t.id = q2.topic_id
      WHERE to_tsvector('simple', q2.question_text) @@ q.tsq
    )
    SELECT m.id, m.question_text, m.difficulty, m.topic_name,
           (SELECT count(*) FROM matched) AS total
    FROM matched m
    ORDER BY m.created_at DESC
    LIMIT 20`,
  params: (i) => ({
    q: ["transaction", "graph traversal", "cache", "index", "deadlock"][i % 5],
    limit: 20,
  }),
  pgParams: (i) => [
    [
      // `to_tsquery` cần cú pháp: các từ nối bằng `|` (OR) — khớp `anyoftext`.
      ["transaction", "graph|traversal", "cache", "index", "deadlock"][i % 5],
    ],
  ],
};

/**
 * S3 — Filter + phân trang + đếm tổng (tương đương endpoint `GET /question-bank/questions/search`).
 */
const S3 = {
  id: "S3-filter-paginate",
  title: "Filter theo topic + độ khó + ngôn ngữ, phân trang + tổng số",
  rationale: "Đường dẫn hot-path của REST API search trong `exam-suite`.",
  dgraph: `
    query S3($topicId: String!, $diff: [Difficulty!], $lang: String, $limit: Int!, $offset: Int!) {
      queryQuestion(
        filter: { topicId: { eq: $topicId }, difficulty: { in: $diff }, language: { allofterms: $lang } },
        first: $limit, offset: $offset, order: { desc: createdAt }
      ) {
        id questionText difficulty language points topic { name }
      }
      aggregateQuestion(filter: { topicId: { eq: $topicId }, difficulty: { in: $diff }, language: { allofterms: $lang } }) { count }
    }`,
  pg: (pid) => `
    SELECT q.id, q.question_text, q.difficulty, q.language, q.points, t.name AS topic_name,
           (SELECT count(*) FROM bench_questions q2
            WHERE q2.topic_id = $1 AND q2.difficulty = ANY($2) AND q2.language = $3) AS total
    FROM bench_questions q
    JOIN bench_topics t ON t.id = q.topic_id
    WHERE q.topic_id = $1 AND q.difficulty = ANY($2) AND q.language = $3
    ORDER BY q.created_at DESC
    LIMIT $4 OFFSET $5`,
  params: (i) => ({
    topicId: `bench-topic-${String(i % 200).padStart(4, "0")}`,
    diff: ["EASY", "MEDIUM", "HARD"],
    lang: "vi",
    limit: 20,
    offset: 0,
  }),
  pgParams: (i) => [
    toUuid(`bench-topic-${String(i % 200).padStart(4, "0")}`),
    ["EASY", "MEDIUM", "HARD"],
    "vi",
    20,
    0,
  ],
};

/**
 * S4 — Traversal đồ thị cấp 1: chủ đề → câu hỏi thuộc chủ đề (1 hop, có phân trang).
 */
const S4 = {
  id: "S4-graph-traversal-depth1",
  title: "Graph traversal cấp 1: topic → questions (kèm đếm tổng)",
  rationale: "Đọc cạnh `topic` — quan hệ chính của Knowledge Graph.",
  dgraph: `
    query S4($topicId: String!, $limit: Int!) {
      queryTopic(filter: { id: { eq: $topicId } }) {
        id name
        questions(first: $limit) { id questionText difficulty }
      }
      aggregateQuestion(filter: { topicId: { eq: $topicId } }) { count }
    }`,
  pg: (pid) => `
    SELECT t.id, t.name, q.id AS q_id, q.question_text, q.difficulty,
           (SELECT count(*) FROM bench_questions q2 WHERE q2.topic_id = t.id) AS total
    FROM bench_topics t
    LEFT JOIN bench_questions q ON q.topic_id = t.id
    WHERE t.id = $1
    LIMIT 20`,
  params: (i) => ({ topicId: `bench-topic-${String(i % 200).padStart(4, "0")}`, limit: 20 }),
  pgParams: (i) => [toUuid(`bench-topic-${String(i % 200).padStart(4, "0")}`)],
};

/**
 * S5 — Traversal đồ thị cấp 2: chủ đề → sub-topic → câu hỏi.
 * Đây là nơi Dgraph "arbitrary-depth join trong 1 network call" được thể hiện;
 * PostgreSQL cần recursive CTE (nhiều bước, có thể nhiều round-trip nếu viết
 * bằng nhiều lệnh SQL riêng — ở đây dùng CTE để làm tròn lợi thế về phía Postgres).
 */
const S5 = {
  id: "S5-graph-traversal-depth2",
  title: "Graph traversal cấp 2: topic → subTopics → questions",
  rationale: "Cây chủ đề nhiều cấp — truy vấn lộ trình ôn tập theo phân cấp.",
  dgraph: `
    query S5($topicId: String!, $limit: Int!) {
      queryTopic(filter: { id: { eq: $topicId } }) {
        id name
        subTopics {
          id name
          questions(first: $limit) { id questionText }
        }
      }
    }`,
  pg: (pid) => `
    WITH RECURSIVE subtree AS (
      SELECT id FROM bench_topics WHERE id = $1
      UNION ALL
      SELECT t.id FROM bench_topics t JOIN subtree s ON t.parent_topic_id = s.id
    )
    SELECT t.id, t.name, q.id AS q_id, q.question_text
    FROM subtree s
    JOIN bench_topics t ON t.id = s.id
    LEFT JOIN bench_questions q ON q.topic_id = t.id
    LIMIT 20`,
  params: (i) => ({ topicId: `bench-topic-${String(i % 30).padStart(4, "0")}`, limit: 5 }),
  pgParams: (i) => [toUuid(`bench-topic-${String(i % 30).padStart(4, "0")}`)],
};

/**
 * S6 — Câu hỏi liên quan: `similarQuestions` + `prerequisites` (2 cạnh ngược chiều).
 * Đây là truy vấn **chỉ có ý nghĩa trong đồ thị** — không có cách tương đương
 * một câu SQL đơn giản; Postgres phải self-join.
 */
const S6 = {
  id: "S6-related-questions",
  title: "Câu hỏi liên quan: similarQuestions + prerequisites (self-join)",
  rationale: "Gợi ý câu ôn tiếp theo — tính năng cốt lõi của ngân hàng câu hỏi.",
  dgraph: `
    query S6($id: String!, $limit: Int!) {
      getQuestion(id: $id) {
        id
        similarQuestions(first: $limit) { id questionText difficulty }
        prerequisites { id questionText }
        dependents(first: $limit) { id questionText }
      }
    }`,
  pg: (pid) => `
    SELECT q.id,
           s.id AS sim_id, s.question_text AS sim_text, s.difficulty AS sim_diff,
           p.id AS pre_id, p.question_text AS pre_text,
           d.id AS dep_id, d.question_text AS dep_text
    FROM bench_questions q
    LEFT JOIN bench_questions s ON s.id = ANY(q.similar_to)
    LEFT JOIN bench_questions p ON p.id = ANY(q.prerequisites)
    LEFT JOIN bench_questions d ON q.id = ANY(d.prerequisites)
    WHERE q.id = $1
    LIMIT 50`,
  params: (i) => ({ id: `bench-q-${String(1000 + i * 13).padStart(7, "0")}`, limit: 10 }),
  pgParams: (i) => [toUuid(`bench-q-${String(1000 + i * 13).padStart(7, "0")}`)],
};

/**
 * S7 — Tổng hợp theo nhóm: đếm câu hỏi theo độ khó trong 1 chủ đề.
 */
const S7 = {
  id: "S7-group-by-aggregate",
  title: "Tổng hợp theo nhóm: count câu hỏi theo độ khó",
  rationale: "Dashboard thống kê ngân hàng câu hỏi theo chủ đề.",
  dgraph: `
    query S7($topicId: String!) {
      queryQuestion(filter: { topicId: { eq: $topicId } }, first: 1000) {
        difficulty
      }
    }`,
  pg: (pid) => `
    SELECT difficulty, count(*) AS cnt
    FROM bench_questions
    WHERE topic_id = $1
    GROUP BY difficulty`,
  params: (i) => ({ topicId: `bench-topic-${String(i % 200).padStart(4, "0")}` }),
  pgParams: (i) => [toUuid(`bench-topic-${String(i % 200).padStart(4, "0")}`)],
};

const SCENARIOS = [S1, S2, S3, S4, S5, S6, S7];

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

async function timeDgraph(scenario, idx) {
  const t0 = performance.now();
  await dgraphQuery(scenario.dgraph, scenario.params(idx));
  return performance.now() - t0;
}

async function timePg(client, scenario, idx) {
  const t0 = performance.now();
  await client.query(scenario.pg(), scenario.pgParams(idx));
  return performance.now() - t0;
}

/**
 * Dùng cho PostgreSQL: `simple` config + `to_tsquery` — không stem, không stopword
 * ⇒ khớp hành vi của Dgraph `anyoftext` (OR giữa các từ, không stem).
 */
async function verifyPlan(client) {
  const res = await client.query(
    `EXPLAIN (ANALYZE, FORMAT JSON) SELECT id FROM bench_questions
     WHERE to_tsvector('simple', question_text) @@ to_tsquery('simple', 'transaction')
     LIMIT 20`,
  );
  const plan = JSON.stringify(res.rows[0]["QUERY PLAN"]);
  return {
    uses_gin: plan.includes("idx_bench_questions_text_fts"),
    uses_seq_scan: plan.includes("Seq Scan"),
    plan: plan.slice(0, 600),
  };
}

async function main() {
  log("🔌 Kết nối…");
  const client = await makePgClient();
  const pgInfo = await client.query("select version()");
  const dgHealth = await fetch(`${args["dgraph-url"]}`)
    .then(() => true)
    .catch(() => false);
  log(`   PostgreSQL: ${pgInfo.rows[0].version.split(" ").slice(0, 2).join(" ")}`);
  log(`   Dgraph endpoint reachable: ${dgHealth}`);

  const counts = await client.query(
    `SELECT (SELECT count(*) FROM bench_questions) AS q,
            (SELECT count(*) FROM bench_topics)   AS t,
            (SELECT count(*) FROM bench_skills)    AS s`,
  );
  log(`   Dataset trong PG: ${JSON.stringify(counts.rows[0])}`);

  const planCheck = await verifyPlan(client);
  log(`   Full-text index dùng GIN: ${planCheck.uses_gin ? "✅" : "❌ (seq scan!)"}`);
  if (!planCheck.uses_gin) {
    log(`   ⚠️  PLAN: ${planCheck.plan}`);
  }

  const results = [];

  for (const scenario of SCENARIOS) {
    process.stdout.write(`\n▶ ${scenario.id} — ${scenario.title}\n`);

    // --- Warmup ---
    for (let i = 0; i < WARMUP; i += 1) {
      await timeDgraph(scenario, i);
      await timePg(client, scenario, i);
    }

    // --- Đo ---
    const dgSamples = [];
    const pgSamples = [];
    for (let i = 0; i < ITERATIONS; i += 1) {
      dgSamples.push(await timeDgraph(scenario, i));
      pgSamples.push(await timePg(client, scenario, i));
    }

    const dg = stats(dgSamples);
    const pg = stats(pgSamples);
    const speedup = pg.p50 / dg.p50;

    results.push({
      id: scenario.id,
      title: scenario.title,
      rationale: scenario.rationale,
      iterations: ITERATIONS,
      dgraph_ms: dg,
      postgres_ms: pg,
      speedup_p50: Math.round(speedup * 100) / 100,
      winner: dg.p50 < pg.p50 ? "dgraph" : "postgres",
    });

    log(`   Dgraph  p50=${dg.p50}ms  p95=${dg.p95}ms  p99=${dg.p99}ms`);
    log(`   Postgres p50=${pg.p50}ms  p95=${pg.p95}ms  p99=${pg.p99}ms`);
    log(`   → Dgraph nhanh hơn ${speedup.toFixed(2)}× ở p50`);
  }

  await client.end();

  // --- Ghi báo cáo ---
  const summary = {
    generatedAt: new Date().toISOString(),
    environment: {
      platform: `${process.platform} ${process.arch}`,
      node: process.version,
      postgres: pgInfo.rows[0].version,
      dgraph: "v25.4.0 (single alpha, no sharding)",
      dataset: counts.rows[0],
      iterations: ITERATIONS,
      warmup: WARMUP,
      fulltext_uses_gin: planCheck.uses_gin,
    },
    results,
  };

  const outDir = args["out-dir"];
  await import("node:fs/promises").then((fs) => fs.mkdir(outDir, { recursive: true }));
  const outPath = `${outDir}/dgraph-vs-postgres-${new Date().toISOString().slice(0, 10)}.json`;
  await (await import("node:fs/promises")).writeFile(outPath, JSON.stringify(summary, null, 2));
  log(`\n💾 Báo cáo: ${outPath}`);

  // --- Bảng tổng hợp ---
  log("");
  log(
    "| Scenario | Dgraph p50 | PG p50 | Dgraph p95 | PG p95 | Dgraph p99 | PG p99 | Dgraph nhanh hơn |",
  );
  log("|---|---|---|---|---|---|---|---|");
  for (const r of results) {
    log(
      `| ${r.id} | ${r.dgraph_ms.p50} ms | ${r.postgres_ms.p50} ms | ${r.dgraph_ms.p95} ms | ${r.postgres_ms.p95} ms | ${r.dgraph_ms.p99} ms | ${r.postgres_ms.p99} ms | ${r.speedup_p50}× |`,
    );
  }
}

main().catch((err) => {
  console.error("❌", err);
  process.exit(1);
});
