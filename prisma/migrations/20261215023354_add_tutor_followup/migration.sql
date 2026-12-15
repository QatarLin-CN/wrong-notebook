-- CreateTable
CREATE TABLE "TutorFollowup" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "errorMode" TEXT NOT NULL,
    "round" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'probing',
    "firstWrongAnswer" TEXT NOT NULL,
    "turnsJson" TEXT NOT NULL DEFAULT '[]',
    "revealed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "TutorFollowup_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "TutorFollowup_userId_status_createdAt_idx" ON "TutorFollowup"("userId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "TutorFollowup_sessionId_questionId_idx" ON "TutorFollowup"("sessionId", "questionId");
