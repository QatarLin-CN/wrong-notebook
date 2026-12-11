-- CreateTable
CREATE TABLE "UnifiedQuestion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "legacyIds" TEXT,
    "questionType" TEXT NOT NULL,
    "stem" TEXT NOT NULL,
    "optionsJson" TEXT,
    "answer" TEXT NOT NULL,
    "analysis" TEXT,
    "aiAnalysis" TEXT,
    "difficultyStars" INTEGER,
    "difficultyLevel" TEXT,
    "subjectId" TEXT,
    "chapter" TEXT,
    "knowledgeTagIds" TEXT,
    "mediaJson" TEXT,
    "score" REAL,
    "source" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "WrongQuestionStat" (
    "bankId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "wrongCount" INTEGER NOT NULL DEFAULT 0,
    "consecutiveCorrect" INTEGER NOT NULL DEFAULT 0,
    "lastWrongAt" DATETIME,
    "masteryProbability" REAL,
    "masteryLevel" INTEGER NOT NULL DEFAULT 0,
    "reviewScheduleJson" TEXT,
    "retired" BOOLEAN NOT NULL DEFAULT false,

    PRIMARY KEY ("bankId", "questionId")
);

-- CreateTable
CREATE TABLE "PracticeBank" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "ExamPublication" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "paperId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "adminToken" TEXT NOT NULL,
    "startAt" DATETIME NOT NULL,
    "endAt" DATETIME NOT NULL,
    "durationMinutes" INTEGER NOT NULL,
    "requireIdentity" BOOLEAN NOT NULL DEFAULT true,
    "allowIpRanges" TEXT,
    "shuffleQuestions" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "ExamSubmission" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "publicationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "candidateKey" TEXT NOT NULL,
    "answersJson" TEXT NOT NULL,
    "score" REAL NOT NULL,
    "totalScore" REAL NOT NULL,
    "correctCount" INTEGER NOT NULL,
    "pendingCount" INTEGER NOT NULL,
    "durationSec" INTEGER NOT NULL,
    "ip" TEXT,
    "userAgent" TEXT,
    "focusLossCount" INTEGER NOT NULL DEFAULT 0,
    "eventJson" TEXT,
    "submittedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE INDEX "UnifiedQuestion_questionType_idx" ON "UnifiedQuestion"("questionType");

-- CreateIndex
CREATE INDEX "UnifiedQuestion_subjectId_idx" ON "UnifiedQuestion"("subjectId");

-- CreateIndex
CREATE INDEX "PracticeBank_ownerId_idx" ON "PracticeBank"("ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "ExamPublication_code_key" ON "ExamPublication"("code");

-- CreateIndex
CREATE INDEX "ExamPublication_paperId_idx" ON "ExamPublication"("paperId");

-- CreateIndex
CREATE INDEX "ExamSubmission_publicationId_idx" ON "ExamSubmission"("publicationId");

-- CreateIndex
CREATE UNIQUE INDEX "ExamSubmission_publicationId_candidateKey_key" ON "ExamSubmission"("publicationId", "candidateKey");
