-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Measurement" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "monitorId" TEXT NOT NULL,
    "startedAt" DATETIME NOT NULL,
    "completedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "success" BOOLEAN NOT NULL,
    "latencyMs" INTEGER,
    "statusCode" INTEGER,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "source" TEXT NOT NULL DEFAULT 'LOCAL',
    "agentId" TEXT,
    "agentTaskId" TEXT,
    "agentStartedAt" DATETIME,
    CONSTRAINT "Measurement_monitorId_fkey" FOREIGN KEY ("monitorId") REFERENCES "Monitor" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Measurement_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Measurement_agentTaskId_fkey" FOREIGN KEY ("agentTaskId") REFERENCES "AgentTask" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Measurement" ("agentId", "agentStartedAt", "agentTaskId", "completedAt", "errorCode", "errorMessage", "id", "latencyMs", "monitorId", "source", "startedAt", "statusCode", "success") SELECT "agentId", "agentStartedAt", "agentTaskId", "completedAt", "errorCode", "errorMessage", "id", "latencyMs", "monitorId", "source", "startedAt", "statusCode", "success" FROM "Measurement";
DROP TABLE "Measurement";
ALTER TABLE "new_Measurement" RENAME TO "Measurement";
CREATE UNIQUE INDEX "Measurement_agentTaskId_key" ON "Measurement"("agentTaskId");
CREATE INDEX "Measurement_monitorId_completedAt_idx" ON "Measurement"("monitorId", "completedAt");
CREATE INDEX "Measurement_agentId_completedAt_idx" ON "Measurement"("agentId", "completedAt");
CREATE TABLE "new_Monitor" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'HTTP',
    "host" TEXT,
    "port" INTEGER,
    "intervalSeconds" INTEGER NOT NULL DEFAULT 60,
    "timeoutMs" INTEGER NOT NULL DEFAULT 5000,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "agentId" TEXT,
    CONSTRAINT "Monitor_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Monitor" ("agentId", "createdAt", "enabled", "host", "id", "intervalSeconds", "kind", "name", "port", "timeoutMs", "updatedAt", "url") SELECT "agentId", "createdAt", "enabled", "host", "id", "intervalSeconds", "kind", "name", "port", "timeoutMs", "updatedAt", "url" FROM "Monitor";
DROP TABLE "Monitor";
ALTER TABLE "new_Monitor" RENAME TO "Monitor";
CREATE INDEX "Monitor_agentId_idx" ON "Monitor"("agentId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
