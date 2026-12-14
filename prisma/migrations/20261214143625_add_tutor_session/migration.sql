-- CreateTable
CREATE TABLE "TutorSession" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "bankId" TEXT,
    "mode" TEXT NOT NULL,
    "questionIds" TEXT NOT NULL,
    "index" INTEGER NOT NULL DEFAULT 0,
    "answersJson" TEXT NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'active',
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "TutorSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_UnifiedQuestion" (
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
    "practiceBankId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "UnifiedQuestion_practiceBankId_fkey" FOREIGN KEY ("practiceBankId") REFERENCES "PracticeBank" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_UnifiedQuestion" ("aiAnalysis", "analysis", "answer", "chapter", "createdAt", "difficultyLevel", "difficultyStars", "id", "knowledgeTagIds", "legacyIds", "mediaJson", "optionsJson", "questionType", "score", "source", "stem", "subjectId", "updatedAt") SELECT "aiAnalysis", "analysis", "answer", "chapter", "createdAt", "difficultyLevel", "difficultyStars", "id", "knowledgeTagIds", "legacyIds", "mediaJson", "optionsJson", "questionType", "score", "source", "stem", "subjectId", "updatedAt" FROM "UnifiedQuestion";
DROP TABLE "UnifiedQuestion";
ALTER TABLE "new_UnifiedQuestion" RENAME TO "UnifiedQuestion";
CREATE INDEX "UnifiedQuestion_questionType_idx" ON "UnifiedQuestion"("questionType");
CREATE INDEX "UnifiedQuestion_subjectId_idx" ON "UnifiedQuestion"("subjectId");
CREATE INDEX "UnifiedQuestion_practiceBankId_idx" ON "UnifiedQuestion"("practiceBankId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "TutorSession_userId_status_createdAt_idx" ON "TutorSession"("userId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "TutorSession_bankId_idx" ON "TutorSession"("bankId");
