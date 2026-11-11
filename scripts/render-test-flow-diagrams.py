#!/usr/bin/env python3
"""Sinh diagram luồng test cho các file spec tiêu biểu (Graphviz -> PNG).

Usage:
    python3 scripts/render-test-flow-diagrams.py [output_dir]
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = Path(sys.argv[1]) if len(sys.argv) > 1 else (
    ROOT / "docs/03-development/testing-reports/flows"
)

# ---------------------------------------------------------------- styles
BLUE = "#DCE6F1"
BLUE_D = "#2E5C8A"
GREEN = "#DFF0D8"
GREEN_D = "#3C763D"
YELLOW = "#FCF8E3"
YELLOW_D = "#8A6D3B"
RED = "#F2DCDB"
RED_D = "#A94442"
GREY = "#F5F5F5"
GREY_D = "#666666"
PURPLE = "#E4DFEC"
PURPLE_D = "#5B4B8A"

BASE = f"""
digraph G {{
  bgcolor="white";
  fontname="Helvetica";
  fontsize=11;
  rankdir=TB;
  splines=ortho;
  nodesep=0.35;
  ranksep=0.42;
  node [shape=box, style="rounded,filled", fillcolor="{GREY}", color="{GREY_D}",
        fontname="Helvetica", fontsize=10, margin="0.16,0.09", penwidth=1.2];
  edge [fontname="Helvetica", fontsize=9, color="{GREY_D}", arrowsize=0.75];
"""

# ---------------------------------------------------------------- diagrams
DIAGRAMS: dict[str, str] = {}

DIAGRAMS["01a-submit-flow"] = BASE + """
  subgraph cluster_submit {
    label="submit() — 10 test case · services/exam-suite/src/modules/submission/submission.service.ts:100";
    fontsize=13; fontcolor="#2E5C8A"; style="rounded,filled"; fillcolor="#F4F8FC";
    margin=12;

    s1 [label="attemptRepo.findActiveByUserAndExamForUpdate()\\n(FOR UPDATE lock, trong transaction)", fillcolor="white", color="#2E5C8A"];
    s2 [label="null → throw\\nAttemptNotFoundError", fillcolor="#F2DCDB", color="#A94442"];
    s3 [label="userId ≠ owner → throw\\nNotAttemptOwnerError", fillcolor="#F2DCDB", color="#A94442"];
    s4 [label="!isActive() → throw\\nAttemptNotActiveError", fillcolor="#F2DCDB", color="#A94442"];
    s5 [label="Tính autoSubmitted\\ndto.isAutoSubmit || quá timeLimit", fillcolor="#FCF8E3", color="#8A6D3B"];
    s6 [label="normalizeAnswers()\\nfilter theo attempt.questionIds", fillcolor="white", color="#2E5C8A"];
    s7 [label="em.find(Answer, bulk 1 query)", fillcolor="white", color="#2E5C8A"];
    s8 [label="Upsert answers\\ncreate mới / update existing", fillcolor="white", color="#2E5C8A"];
    s9 [label="em.save(AnswerSnapshot)\\n— audit trail", fillcolor="white", color="#2E5C8A"];
    s10 [label="status = SUBMITTED | EXPIRED\\nem.save(ExamAttempt)", fillcolor="white", color="#2E5C8A"];
    s11 [label="publishSubmittedInTx()\\n— event ExamSubmitted", fillcolor="#E4DFEC", color="#5B4B8A"];
    s12 [label="RETURN ApiResponse.success()\\n{attemptId, submittedAt,\\nautoSubmitted}", fillcolor="#DFF0D8", color="#3C763D"];

    s1 -> s2; s1 -> s3; s1 -> s4; s1 -> s5;
    s5 -> s6 -> s7 -> s8 -> s9 -> s10 -> s11 -> s12;

    { rank=same; s2; s3; s4; }
  }
}
"""

DIAGRAMS["01b-grade-flow"] = BASE + """
  subgraph cluster_grade {
    label="gradeAttempt() — 10 test case · services/exam-suite/src/modules/submission/submission.service.ts:253";
    fontsize=13; fontcolor="#3C763D"; style="rounded,filled"; fillcolor="#F6FAF4";
    margin=12;

    g1 [label="em.findOne(ExamAttempt,\\nrelations: [exam])", fillcolor="white", color="#3C763D"];
    g2 [label="null → throw\\nAttemptNotFoundError", fillcolor="#F2DCDB", color="#A94442"];
    g3 [label="role ≠ ADMIN && ≠ INSTRUCTOR\\n→ 403 Forbidden", fillcolor="#F2DCDB", color="#A94442"];
    g4 [label="INSTRUCTOR nhưng không phải\\ninstructor của exam → 403", fillcolor="#F2DCDB", color="#A94442"];
    g5 [label="status = GRADED → throw\\nAttemptNotInGradedStateError", fillcolor="#F2DCDB", color="#A94442"];
    g6 [label="questionIds rỗng\\n→ 400 No questions to grade", fillcolor="#F2DCDB", color="#A94442"];
    g7 [label="em.createQueryBuilder(Question)\\nleftJoinAndSelect options", fillcolor="white", color="#3C763D"];
    g8 [label="gradingService.autoGrade(q, answer)\\ncho từng câu", fillcolor="white", color="#3C763D"];
    g9 [label="!requiresManual → cộng điểm\\nautoGradedCount++", fillcolor="#DFF0D8", color="#3C763D"];
    g10 [label="requiresManual → manualGradedCount++\\nchờ instructor chấm", fillcolor="#FCF8E3", color="#8A6D3B"];
    g11 [label="percentageScore = totalScore/maxScore*100\\npassed = pct >= passingScore", fillcolor="white", color="#3C763D"];
    g12 [label="finalGrading = manualGradedCount === 0\\n→ status GRADED + gradedAt", fillcolor="white", color="#3C763D"];
    g13 [label="publishGradedInTx()\\n— event ExamGraded", fillcolor="#E4DFEC", color="#5B4B8A"];
    g14 [label="RETURN {score, maxScore, percentageScore,\\npassed, autoGradedCount, manualGradedCount,\\nfinalGrading}", fillcolor="#DFF0D8", color="#3C763D"];

    g1 -> g2; g1 -> g3; g3 -> g4; g1 -> g5; g1 -> g6;
    g1 -> g7 -> g8; g8 -> g9; g8 -> g10;
    g9 -> g11; g10 -> g11; g11 -> g12 -> g13 -> g14;

    { rank=same; g2; g3; g5; g6; }
  }
}
"""

DIAGRAMS["02-session-cache-service"] = BASE + """
  k1 [label="ioes:exam:session:attempt:{id}\\nHASH — SessionState (8 field) · TTL = ttlSec\\nsetSession() / getSession() / updateStatus() / deleteSession()", fillcolor="white", color="#8A6D3B"];
  k2 [label="ioes:exam:timer:attempt:{id}\\nSTRING — deadline epoch ms · SET key val EX ttl\\nsetDeadline() / getDeadline()", fillcolor="white", color="#8A6D3B"];
  k3 [label="ioes:exam:ws:attempt:{id}:student\\nSTRING — websocket session id · SET key val EX ttl\\nsetStudentWsSession() / getStudentWsSession()", fillcolor="white", color="#8A6D3B"];
  k4 [label="ioes:exam:lock:attempt:{id}:submit\\nSTRING — distributed lock token · SET key token EX ttl NX\\nacquireSubmitLock() / releaseSubmitLock() (Lua eval)", fillcolor="white", color="#8A6D3B"];

  k1 -> k2 -> k3 -> k4 [style=invis];

  note1 [label="setSession(): hset(key1, 8 field) + expire(key1, ttl)", fillcolor="#DFF0D8", color="#3C763D"];
  note2 [label="getSession(): hgetall(key1) → map string → typed\\nNumber() / '1'→true / ''→undefined", fillcolor="#DFF0D8", color="#3C763D"];
  note3 [label="deleteSession(): del(key1, key2, key3) — xoá 3 key cùng lúc", fillcolor="#DFF0D8", color="#3C763D"];
  note4 [label="acquireSubmitLock(): set(key4, token, 'EX', ttl, 'NX')\\nreleaseSubmitLock(): eval(Lua get==token → del, atomic)", fillcolor="#FCF8E3", color="#8A6D3B"];

  k1 -> note1 [style=dashed, color="#999999"];
  k1 -> note2 [style=dashed, color="#999999"];
  k3 -> note3 [style=dashed, color="#999999"];
  k4 -> note4 [style=dashed, color="#999999"];
}
"""

DIAGRAMS["03-question-owner-guard"] = BASE + """
  g0 [label="canActivate(context)", shape=ellipse, fillcolor="#F4F8FC", color="#2E5C8A", penwidth=1.6];
  g1 [label="request = context.switchToHttp().getRequest()\nuser = request.user as JwtPayload", fillcolor="white", color="#2E5C8A"];
  g2 [label="!user → throw ForbiddenException\n'User not authenticated'", fillcolor="#F2DCDB", color="#A94442"];
  g3 [label="user.role === 'ADMIN' → return true\n(BYPASS — KHÔNG query DB)", fillcolor="#DFF0D8", color="#3C763D"];
  g4 [label="questionId = request.params?.id", fillcolor="white", color="#2E5C8A"];
  g5 [label="!questionId → log warn + return false\n(không throw)", fillcolor="#FCF8E3", color="#8A6D3B"];
  g6 [label="repo.findOne({\n  where: { id },\n  select: ['id','createdBy']\n})", fillcolor="white", color="#2E5C8A"];
  g7 [label="!question → throw ForbiddenException\n'Question not found'", fillcolor="#F2DCDB", color="#A94442"];
  g8 [label="question.createdBy !== user.sub → log warn\n+ throw 'You do not own this question'", fillcolor="#F2DCDB", color="#A94442"];
  g9 [label="return true", fillcolor="#DFF0D8", color="#3C763D"];

  g0 -> g1;
  g1 -> g2 [label="  không auth"];
  g1 -> g3 [label="  ADMIN"];
  g3 -> g9;
  g1 -> g4 [label="  user hợp lệ"];
  g4 -> g5 [label="  thiếu id"];
  g4 -> g6 [label="  có id"];
  g6 -> g7 [label="  không tồn tại"];
  g6 -> g8 [label="  khác owner"];
  g6 -> g9 [label="  đúng owner"];
}
"""

DIAGRAMS["04-dgraph-enum-mapper"] = BASE + """
  m0 [label="toDgraphQuestionType(value)", shape=ellipse, fillcolor="#F4F8FC", color="#2E5C8A", penwidth=1.6];
  m1 [label="value === undefined | null | ''\n→ return undefined", fillcolor="#F2DCDB", color="#A94442"];
  m2 [label="QUESTION_TYPE_MAP[value]", fillcolor="white", color="#2E5C8A"];
  m3 [label="UPPERCASE Dgraph enum\nMULTIPLE_CHOICE · MULTIPLE_SELECT ·\nTRUE_FALSE · SHORT_ANSWER · ESSAY · CODING", fillcolor="#DFF0D8", color="#3C763D"];
  m4 [label="không có trong map\n→ return undefined", fillcolor="#F2DCDB", color="#A94442"];

  m0 -> m1;
  m0 -> m2 [label="  có giá trị"];
  m2 -> m3 [label="  khớp map"];
  m2 -> m4 [label="  lạ"];

  d0 [label="toDgraphDifficulty(value)", shape=ellipse, fillcolor="#F6FAF4", color="#3C763D", penwidth=1.6];
  d1 [label="value === undefined | null | ''\n→ return undefined", fillcolor="#F2DCDB", color="#A94442"];
  d2 [label="DIFFICULTY_MAP[value]", fillcolor="white", color="#3C763D"];
  d3 [label="VERY_EASY · EASY · MEDIUM · HARD · VERY_HARD", fillcolor="#DFF0D8", color="#3C763D"];
  d4 [label="không có trong map → undefined", fillcolor="#F2DCDB", color="#A94442"];

  d0 -> d1;
  d0 -> d2 [label="  có giá trị"];
  d2 -> d3 [label="  khớp map"];
  d2 -> d4 [label="  lạ"];

  note [label="BẢN CHẤT: PostgreSQL lưu enum lowercase\\n('multiple_choice'), Dgraph schema dùng UPPERCASE.\\nGửi lowercase sang Dgraph sẽ bị reject:\\nExpected type Difficulty!, found \\"medium\\"", shape=note, fillcolor="#FCF8E3", color="#8A6D3B", fontsize=9];
  m3 -> note [style=dashed, color="#8A6D3B"];
  d3 -> note [style=dashed, color="#8A6D3B"];
}
"""

DIAGRAMS["05a-exam-controller"] = BASE + """
  c1 [label="HTTP request\\n+ @CurrentUser() user", fillcolor="white", color="#2E5C8A"];
  c2 [label="list(user)\\n→ list(userId, role)", fillcolor="white", color="#2E5C8A"];
  c3 [label="adminOverview()\\n→ adminOverview()", fillcolor="white", color="#2E5C8A"];
  c4 [label="adminStats()\\n→ adminStats()", fillcolor="white", color="#2E5C8A"];
  c5 [label="gradingQueue(user, limit)\\n→ gradingQueue(role, userId, limit)", fillcolor="white", color="#2E5C8A"];
  c6 [label="gradingStats(user)\\n→ gradingStats(role, userId)", fillcolor="white", color="#2E5C8A"];
  c7 [label="getById(id)\\n→ getById(id)", fillcolor="white", color="#2E5C8A"];
  c8 [label="start(id, user)\\n→ startExam(id, userId, correlationId?)", fillcolor="white", color="#2E5C8A"];
  c9 [label="return service result nguyên vẹn\\n(không wrap lại)", fillcolor="#DFF0D8", color="#3C763D"];
  c1 -> c2 -> c9;
  c1 -> c3 -> c9;
  c1 -> c4 -> c9;
  c1 -> c5 -> c9;
  c1 -> c6 -> c9;
  c1 -> c7 -> c9;
  c1 -> c8 -> c9;

  { rank=same; c2; c3; c4; }
  { rank=same; c5; c6; c7; c8; }
  c4 -> c5 [style=invis];
}
"""

DIAGRAMS["05b-attempt-controller"] = BASE + """
  subgraph cluster_a {
    label="AttemptController — 4 test case · services/exam-suite/src/modules/exam/exam.controller.ts";
    fontsize=13; fontcolor="#5B4B8A"; style="rounded,filled"; fillcolor="#F7F5FB";
    margin=12;
    a0 [label="HTTP request\n+ @CurrentUser() user", fillcolor="white", color="#5B4B8A"];
    a1 [label="list(user)\n→ examService.listAttemptsByUser(userId)", fillcolor="white", color="#5B4B8A"];
    a2 [label="getById(id, user)\n→ examService.getAttemptForUser(id, userId, role)", fillcolor="white", color="#5B4B8A"];
    a3 [label="cancel(id, user)\n→ examService.cancelAttempt(id, userId)", fillcolor="white", color="#5B4B8A"];
    a4 [label="ASSERT: đúng thứ tự tham số, đúng role,\ncorrelationId được truyền tiếp xuống service", fillcolor="#E4DFEC", color="#5B4B8A"];
    a0 -> a1 -> a4;
    a0 -> a2 -> a4;
    a0 -> a3 -> a4;
  }
}
"""

DIAGRAMS["06-mock-strategy"] = BASE + """
  r1 [label="CODE THẬT — được thực thi\\n· Business logic thuần: normalizeAnswers(), parseRawAnswer(), tính autoSubmitted, tính score\\n· Guard / policy: role check, ownership check, ADMIN bypass\\n· Key building & type mapping: ioes:exam:* key, enum → UPPERCASE\\n· Controller routing: param forwarding, correlationId propagation", fillcolor="#DFF0D8", color="#3C763D"];
  k1 [label="BỊ MOCK — ranh giới I/O, KHÔNG được kiểm chứng trong unit test\\n· PostgreSQL / TypeORM: DataSource.transaction, EntityManager, Repository, QueryBuilder\\n· Redis / ioredis: hset, hgetall, get, set, del, expire, eval\\n· Dgraph HTTP client: GraphQL query\\n· Kafka event publisher: publishSubmittedInTx, publishGradedInTx\\n· MinIO / S3 storage: SigV4 URL generation, upload", fillcolor="#F2DCDB", color="#A94442"];
  r1 -> k1 [style=dashed, color="#999999", label="  ranh giới mock"];

  note [label="Hệ quả: unit test KHÔNG bắt được lỗi SQL/cột sai, lỗi Redis script,\\nlỗi GraphQL payload, lỗi Kafka contract → cần integration test cho các phần này",
        shape=note, fillcolor="#FCF8E3", color="#8A6D3B", fontsize=9];
  k1 -> note;
}
"""


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for name, dot_src in DIAGRAMS.items():
        src = OUT_DIR / f"{name}.dot"
        png = OUT_DIR / f"{name}.png"
        src.write_text(dot_src, encoding="utf-8")
        result = subprocess.run(
            ["dot", "-Tpng", "-Gdpi=150", str(src), "-o", str(png)],
            capture_output=True,
            text=True,
        )
        if result.returncode != 0:
            print(f"FAIL {name}: {result.stderr.strip()}")
            continue
        print(f"OK   {png.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
