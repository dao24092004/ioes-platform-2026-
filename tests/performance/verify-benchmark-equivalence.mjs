#!/usr/bin/env node
/**
 * Kiểm chứng TƯƠNG ĐƯƠNG NGỮ NGHĨA giữa Dgraph và PostgreSQL.
 *
 * ## Vì sao cần bước này
 *
 * Benchmark chỉ có ý nghĩa nếu hai truy vấn **trả cùng tập kết quả**. Nếu
 * Dgraph trả 617 câu còn PostgreSQL trả 0 câu (do lệch cách stem/đếm từ), thì
 * "Dgraph nhanh hơn 10×" hoàn toàn vô nghĩa — chỉ là vì PostgreSQL không tìm
 * thấy gì.
 *
 * Script này chạy từng case, lấy **tập id** từ cả hai engine, rồi so:
 *   - `match`     — hai tập giống hệt
 *   - `subset`    — một tập là tập con của tập kia (thường do khác biệt ORDER BY / LIMIT)
 *   - `mismatch`  — khác nhau (in chi tiết)
 *
 * ## Dùng
 *
 * ```bash
 * node tests/performance/verify-benchmark-equivalence.mjs \
 *   --pg-port 5433 --pg-database ioes_bench --pg-password ioes_dev_password \
 *   --dgraph-url http://localhost:18180/graphql
 * ```
 */

import { createRequire } from "node:module";

const require = createRequire(new URL("../../services/exam-suite/package.json", import.meta.url));
const pg = require("pg");

import { createHash } from "node:crypto";

const args = {
  "pg-host": "localhost",
  "pg-port": "5433",
  "pg-user": "ioes",
  "pg-password": "ioes_dev_password",
  "pg-database": "ioes_bench",
  "dgraph-url": "http://localhost:18180/graphql",
  "out-dir": "tests/performance/reports",
};

for (let i = 2; i < process.argv.length; i += 2) {
  const key = process.argv[i].replace(/^--/, "");
  if (key in args) args[key] = process.argv[i + 1];
}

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

/**
 * PostgreSQL dùng uuid làm PK còn Dgraph dùng string id gốc (`bench-q-...`).
 * Để so sánh được, ta chuẩn hoá **mọi** id về dạng string gốc.
 * Vì uuid sinh deterministic từ string gốc ⇒ ta dựng map ngược bằng cách
 * duyệt dataset id và tính uuid tương ứng.
 */
const UUID_TO_ORIGINAL = new Map();

function registerOriginals(ids) {
  for (const id of ids) {
    UUID_TO_ORIGINAL.set(toUuid(id), id);
  }
}

/** Chuẩn hoá id từ PostgreSQL (uuid) về id gốc của Dgraph. */
function fromPg(id) {
  return UUID_TO_ORIGINAL.get(id) ?? id;
}

const log = (...a) => process.stdout.write(`${a.join(" ")}\n`);

async function dgraphQuery(query, variables = {}) {
  const res = await fetch(args["dgraph-url"], {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json();
  if (body.errors) throw new Error(`Dgraph: ${JSON.stringify(body.errors).slice(0, 500)}`);
  return body.data;
}

function setOf(arr) {
  return new Set(arr);
}

function diff(a, b) {
  const onlyA = [...a].filter((x) => !b.has(x));
  const onlyB = [...b].filter((x) => !a.has(x));
  return { onlyA, onlyB };
}

// ---------------------------------------------------------------------------
// Cases: mỗi case trả về { dgraph: {query, vars, pick}, pg: {sql, params, pick} }
// ---------------------------------------------------------------------------

const CASES = [
  {
    id: "V1-point-lookup",
    desc: "Lấy 1 câu hỏi theo id — kiểm tra đường dẫn primary key",
    dgraph: {
      query: `query V1($id: String!) { getQuestion(id: $id) { id questionText topic { id } } }`,
      vars: { id: "bench-q-0000123" },
      pick: (d) => (d.getQuestion ? [d.getQuestion.id] : []),
    },
    pg: {
      sql: `SELECT q.id, q.question_text, t.id AS topic_id
            FROM bench_questions q JOIN bench_topics t ON t.id = q.topic_id
            WHERE q.id = $1`,
      params: [toUuid("bench-q-0000123")],
      pick: (rows) => (rows.length ? [fromPg(rows[0].id)] : []),
    },
  },
  {
    id: "V2-fulltext-single-term",
    desc: "Full-text 1 từ — so khớp tập id từ GIN(tsvector) vs anyoftext",
    dgraph: {
      query: `query V2($q: String!) {
        queryQuestion(filter: { questionText: { anyoftext: $q } }, first: 10000) { id }
      }`,
      vars: { q: "transaction" },
      pick: (d) => d.queryQuestion.map((x) => x.id),
    },
    pg: {
      sql: `SELECT id FROM bench_questions
            WHERE to_tsvector('simple', question_text) @@ to_tsquery('simple', $1)`,
      params: ["transaction"],
      pick: (rows) => rows.map((r) => fromPg(r.id)),
    },
  },
  {
    id: "V3-fulltext-multi-term",
    desc: "Full-text nhiều từ (OR) — `anyoftext` vs `to_tsquery` với `|`",
    dgraph: {
      query: `query V3($q: String!) {
        queryQuestion(filter: { questionText: { anyoftext: $q } }, first: 10000) { id }
      }`,
      vars: { q: "transaction cache" },
      pick: (d) => d.queryQuestion.map((x) => x.id),
    },
    pg: {
      sql: `SELECT id FROM bench_questions
            WHERE to_tsvector('simple', question_text) @@ to_tsquery('simple', $1)`,
      params: ["transaction | cache"],
      pick: (rows) => rows.map((r) => fromPg(r.id)),
    },
  },
  {
    id: "V4-filter-by-topic",
    desc: "Filter theo topicId (hash index) — so tập id",
    dgraph: {
      query: `query V4($t: String!) {
        queryQuestion(filter: { topicId: { eq: $t } }, first: 2000) { id }
      }`,
      vars: { t: "bench-topic-0007" },
      pick: (d) => d.queryQuestion.map((x) => x.id),
    },
    pg: {
      sql: `SELECT id FROM bench_questions WHERE topic_id = $1`,
      params: [toUuid("bench-topic-0007")],
      pick: (rows) => rows.map((r) => fromPg(r.id)),
    },
  },
  {
    id: "V5-filter-topic-difficulty-language",
    desc: "Filter 3 chiều topic + difficulty + language — so tập id",
    dgraph: {
      query: `query V5($t: String!, $d: [Difficulty!], $l: String) {
        queryQuestion(filter: { topicId: { eq: $t }, difficulty: { in: $d }, language: { allofterms: $l } }, first: 2000) { id }
      }`,
      vars: { t: "bench-topic-0007", d: ["EASY", "MEDIUM", "HARD"], l: "vi" },
      pick: (d) => d.queryQuestion.map((x) => x.id),
    },
    pg: {
      sql: `SELECT id FROM bench_questions
            WHERE topic_id = $1 AND difficulty = ANY($2) AND language = $3`,
      params: [toUuid("bench-topic-0007"), ["EASY", "MEDIUM", "HARD"], "vi"],
      pick: (rows) => rows.map((r) => fromPg(r.id)),
    },
  },
  {
    id: "V6-topic-questions-traversal",
    desc: "Traversal topic → questions — so tập id qua cạnh đồ thị",
    dgraph: {
      query: `query V6($t: String!) {
        queryTopic(filter: { id: { eq: $t } }) {
          id questions(first: 2000) { id }
        }
      }`,
      vars: { t: "bench-topic-0007" },
      pick: (d) => (d.queryTopic[0]?.questions ?? []).map((x) => x.id),
    },
    pg: {
      sql: `SELECT id FROM bench_questions WHERE topic_id = $1`,
      params: [toUuid("bench-topic-0007")],
      pick: (rows) => rows.map((r) => fromPg(r.id)),
    },
  },
  {
    id: "V7-related-questions",
    desc: "similarQuestions + prerequisites — so tập id qua self-join",
    // Lưu ý hướng cạnh:
    //   - Dgraph `similarQuestions` là cạnh **ngược** của `similarTo`
    //     (`similarQuestions: [Question] @hasInverse(field: similarTo)`).
    //     ⇒ để PG tương đương phải tìm những câu mà `q.similar_to` chứa id này.
    //   - `prerequisites` là cạnh thuận (con trỏ tới câu cần ôn trước).
    dgraph: {
      query: `query V7($id: String!) {
        getQuestion(id: $id) {
          id
          similarQuestions(first: 100) { id }
          prerequisites { id }
        }
      }`,
      vars: { id: "bench-q-0005000" },
      pick: (d) => [
        ...(d.getQuestion?.similarQuestions ?? []).map((x) => x.id),
        ...(d.getQuestion?.prerequisites ?? []).map((x) => x.id),
      ],
    },
    pg: {
      sql: `SELECT s.id FROM bench_questions q2, unnest(q2.similar_to) AS s(id)
            WHERE $1 = ANY(q2.similar_to)
            UNION ALL
            SELECT p.id FROM bench_questions q, unnest(q.prerequisites) AS p(id)
            WHERE q.id = $1`,
      params: [toUuid("bench-q-0005000")],
      pick: (rows) => rows.map((r) => fromPg(r.id)),
    },
  },
  {
    id: "V8-topic-hierarchy-depth2",
    desc: "Cây chủ đề 2 cấp (topic → subTopics → questions) — so tập id",
    dgraph: {
      query: `query V8($t: String!) {
        queryTopic(filter: { id: { eq: $t } }) {
          id
          subTopics { id questions(first: 2000) { id } }
        }
      }`,
      vars: { t: "bench-topic-0000" },
      pick: (d) =>
        (d.queryTopic[0]?.subTopics ?? []).flatMap((s) => (s.questions ?? []).map((x) => x.id)),
    },
    pg: {
      sql: `WITH RECURSIVE subtree AS (
              SELECT id FROM bench_topics WHERE id = $1
              UNION ALL
              SELECT t.id FROM bench_topics t JOIN subtree s ON t.parent_topic_id = s.id
            )
            SELECT q.id FROM bench_questions q JOIN subtree s ON q.topic_id = s.id`,
      params: [toUuid("bench-topic-0000")],
      pick: (rows) => rows.map((r) => fromPg(r.id)),
    },
  },
  {
    id: "V9-group-by-difficulty",
    desc: "Tổng hợp count theo độ khó — so giá trị count từng nhóm",
    dgraph: {
      query: `query V9($t: String!) {
        queryQuestion(filter: { topicId: { eq: $t } }, first: 2000) { difficulty }
      }`,
      vars: { t: "bench-topic-0007" },
      pick: (d) => {
        const m = new Map();
        for (const q of d.queryQuestion) m.set(q.difficulty, (m.get(q.difficulty) ?? 0) + 1);
        return [...m.entries()].sort().map(([k, v]) => `${k}=${v}`);
      },
    },
    pg: {
      sql: `SELECT difficulty, count(*)::text AS cnt FROM bench_questions
            WHERE topic_id = $1 GROUP BY difficulty ORDER BY difficulty`,
      params: [toUuid("bench-topic-0007")],
      pick: (rows) => rows.map((r) => `${r.difficulty}=${r.cnt}`),
    },
  },
  {
    id: "V10-aggregate-total-count",
    desc: "Tổng số câu hỏi — so giá trị `aggregateQuestion.count`",
    dgraph: {
      query: `query V10 { aggregateQuestion { count } }`,
      vars: {},
      pick: (d) => [String(d.aggregateQuestion.count)],
    },
    pg: {
      sql: `SELECT count(*)::text AS cnt FROM bench_questions`,
      params: [],
      pick: (rows) => [rows[0].cnt],
    },
  },
];

// ---------------------------------------------------------------------------

async function main() {
  const client = new pg.Client({
    host: args["pg-host"],
    port: Number(args["pg-port"]),
    user: args["pg-user"],
    password: args["pg-password"],
    database: args["pg-database"],
  });
  await client.connect();

  // Nạp map uuid → id gốc (Dgraph dùng id gốc `bench-q-0000000`,
  // PostgreSQL dùng uuid sinh deterministic từ id gốc đó).
  {
    const counts = await client.query(
      `SELECT (SELECT count(*) FROM bench_questions) AS q,
              (SELECT count(*) FROM bench_topics)   AS t`,
    );
    const { q, t } = counts.rows[0];
    const originals = [];
    for (let i = 0; i < Number(q); i += 1) {
      originals.push(`bench-q-${String(i).padStart(7, "0")}`);
    }
    for (let i = 0; i < Number(t); i += 1) {
      originals.push(`bench-topic-${String(i).padStart(4, "0")}`);
    }
    registerOriginals(originals);
  }

  const results = [];
  let failures = 0;

  for (const c of CASES) {
    const dgData = await dgraphQuery(c.dgraph.query, c.dgraph.vars);
    const pgRes = await client.query(c.pg.sql, c.pg.params);
    const pgRows = pgRes.rows ?? [];

    const dgSet = setOf(c.dgraph.pick(dgData));
    const pgSet = setOf(c.pg.pick(pgRows));

    const { onlyA, onlyB } = diff(dgSet, pgSet);
    let verdict;
    if (dgSet.size === pgSet.size && onlyA.length === 0 && onlyB.length === 0) {
      verdict = "match";
    } else if (onlyA.length === 0 || onlyB.length === 0) {
      verdict = "subset";
    } else {
      verdict = "mismatch";
    }

    // |A ∩ B| = |A| - |A \ B|;  |A ∪ B| = |A ∩ B| + |A \ B| + |B \ A|
    const intersection = dgSet.size - onlyA.length;
    const union = intersection + onlyA.length + onlyB.length;
    const record = {
      id: c.id,
      desc: c.desc,
      verdict,
      dgraph_count: dgSet.size,
      postgres_count: pgSet.size,
      only_in_dgraph: onlyA.slice(0, 10),
      only_in_postgres: onlyB.slice(0, 10),
      // Jaccard = |A ∩ B| / |A ∪ B|
      jaccard: union === 0 ? 1 : Math.round((intersection / union) * 1000) / 1000,
    };
    results.push(record);

    const icon = verdict === "match" ? "✅" : verdict === "subset" ? "🟡" : "❌";
    log(
      `${icon} ${c.id} — ${verdict}  (Dgraph: ${record.dgraph_count}, PG: ${record.postgres_count}, Jaccard: ${record.jaccard})`,
    );
    if (verdict === "mismatch") {
      failures += 1;
      log(`     chỉ có ở Dgraph: ${record.only_in_dgraph.join(", ") || "(rỗng)"}`);
      log(`     chỉ có ở PG   : ${record.only_in_postgres.join(", ") || "(rỗng)"}`);
    }
  }

  await client.end();

  const summary = {
    generatedAt: new Date().toISOString(),
    total: results.length,
    matched: results.filter((r) => r.verdict === "match").length,
    subset: results.filter((r) => r.verdict === "subset").length,
    mismatched: failures,
    results,
  };

  const fs = await import("node:fs/promises");
  await fs.mkdir(args["out-dir"], { recursive: true });
  const outPath = `${args["out-dir"]}/equivalence-${new Date().toISOString().slice(0, 10)}.json`;
  await fs.writeFile(outPath, JSON.stringify(summary, null, 2));
  log(`\n💾 Báo cáo: ${outPath}`);
  log(`   match=${summary.matched} subset=${summary.subset} mismatch=${summary.mismatched}`);

  if (failures > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error("❌", err);
  process.exit(1);
});
