BEGIN;

-- CreateTable
CREATE TABLE "matches" (
    "id" TEXT NOT NULL,
    "lastSeq" BIGINT NOT NULL DEFAULT 0,
    "nextDueAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "enabled" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "matches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "games" (
    "id" UUID NOT NULL,
    "matchId" TEXT NOT NULL,
    "cycle" INTEGER NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMPTZ(3),
    "result" TEXT,

    CONSTRAINT "games_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sides" (
    "gameId" UUID NOT NULL,
    "side" TEXT NOT NULL,
    "teamName" TEXT NOT NULL,

    CONSTRAINT "sides_pkey" PRIMARY KEY ("gameId","side")
);

-- CreateTable
CREATE TABLE "players" (
    "gameId" UUID NOT NULL,
    "side" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "displayName" TEXT NOT NULL,

    CONSTRAINT "players_pkey" PRIMARY KEY ("gameId","side","position")
);

-- CreateTable
CREATE TABLE "innings" (
    "gameId" UUID NOT NULL,
    "innings" INTEGER NOT NULL,
    "side" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "target" INTEGER,
    "runs" INTEGER NOT NULL DEFAULT 0,
    "wickets" INTEGER NOT NULL DEFAULT 0,
    "legalBalls" INTEGER NOT NULL DEFAULT 0,
    "strikerPosition" INTEGER,
    "partnerPosition" INTEGER,
    "endReason" TEXT,
    "endSeq" BIGINT,

    CONSTRAINT "innings_pkey" PRIMARY KEY ("gameId","innings")
);

-- CreateTable
CREATE TABLE "overs" (
    "gameId" UUID NOT NULL,
    "innings" INTEGER NOT NULL,
    "over" INTEGER NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "firstSeq" BIGINT,
    "lastSeq" BIGINT,
    "legalBalls" INTEGER NOT NULL DEFAULT 0,
    "runs" INTEGER NOT NULL DEFAULT 0,
    "actualBucket" TEXT,

    CONSTRAINT "overs_pkey" PRIMARY KEY ("gameId","innings","over")
);

-- CreateTable
CREATE TABLE "balls" (
    "matchId" TEXT NOT NULL,
    "seq" BIGINT NOT NULL,
    "gameId" UUID NOT NULL,
    "innings" INTEGER NOT NULL,
    "over" INTEGER NOT NULL,
    "side" TEXT NOT NULL,
    "strikerPosition" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "batRuns" INTEGER NOT NULL,
    "extras" INTEGER NOT NULL,
    "wicket" BOOLEAN NOT NULL,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "afterJson" JSONB NOT NULL,
    "formatVersion" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "balls_pkey" PRIMARY KEY ("matchId","seq")
);

-- CreateTable
CREATE TABLE "predictions" (
    "gameId" UUID NOT NULL,
    "innings" INTEGER NOT NULL,
    "over" INTEGER NOT NULL,
    "userId" UUID NOT NULL,
    "bucket" TEXT NOT NULL,
    "submittedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "predictions_pkey" PRIMARY KEY ("gameId","innings","over","userId")
);

-- CreateTable
CREATE TABLE "chat_attempts" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "admittedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat" (
    "id" UUID NOT NULL,
    "matchId" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commentary" (
    "matchId" TEXT NOT NULL,
    "seq" BIGINT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseUntil" TIMESTAMPTZ(3),
    "leaseToken" UUID,
    "line" TEXT,
    "model" TEXT,
    "completedAt" TIMESTAMPTZ(3),

    CONSTRAINT "commentary_pkey" PRIMARY KEY ("matchId","seq")
);

-- CreateTable
CREATE TABLE "outbox" (
    "id" UUID NOT NULL,
    "matchId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseUntil" TIMESTAMPTZ(3),
    "leaseToken" UUID,
    "publishedAt" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "outbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "games_matchId_cycle_key" ON "games"("matchId", "cycle");

-- CreateIndex
CREATE UNIQUE INDEX "games_matchId_id_key" ON "games"("matchId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "innings_gameId_innings_side_key" ON "innings"("gameId", "innings", "side");

-- CreateIndex
CREATE INDEX "balls_gameId_innings_over_seq_idx" ON "balls"("gameId", "innings", "over", "seq");

-- CreateIndex
CREATE INDEX "balls_gameId_side_strikerPosition_idx" ON "balls"("gameId", "side", "strikerPosition");

-- CreateIndex
CREATE INDEX "predictions_gameId_userId_idx" ON "predictions"("gameId", "userId");

-- CreateIndex
CREATE INDEX "chat_attempts_userId_admittedAt_idx" ON "chat_attempts"("userId", "admittedAt");

-- CreateIndex
CREATE INDEX "chat_matchId_createdAt_id_idx" ON "chat"("matchId", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "outbox_dedupeKey_key" ON "outbox"("dedupeKey");

-- AddForeignKey
ALTER TABLE "games" ADD CONSTRAINT "games_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "matches"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sides" ADD CONSTRAINT "sides_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "games"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "players" ADD CONSTRAINT "players_gameId_side_fkey" FOREIGN KEY ("gameId", "side") REFERENCES "sides"("gameId", "side") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "innings" ADD CONSTRAINT "innings_gameId_side_fkey" FOREIGN KEY ("gameId", "side") REFERENCES "sides"("gameId", "side") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "innings" ADD CONSTRAINT "innings_gameId_side_strikerPosition_fkey" FOREIGN KEY ("gameId", "side", "strikerPosition") REFERENCES "players"("gameId", "side", "position") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "innings" ADD CONSTRAINT "innings_gameId_side_partnerPosition_fkey" FOREIGN KEY ("gameId", "side", "partnerPosition") REFERENCES "players"("gameId", "side", "position") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "overs" ADD CONSTRAINT "overs_gameId_innings_fkey" FOREIGN KEY ("gameId", "innings") REFERENCES "innings"("gameId", "innings") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "balls" ADD CONSTRAINT "balls_matchId_gameId_fkey" FOREIGN KEY ("matchId", "gameId") REFERENCES "games"("matchId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "balls" ADD CONSTRAINT "balls_gameId_innings_over_fkey" FOREIGN KEY ("gameId", "innings", "over") REFERENCES "overs"("gameId", "innings", "over") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "balls" ADD CONSTRAINT "balls_gameId_innings_side_fkey" FOREIGN KEY ("gameId", "innings", "side") REFERENCES "innings"("gameId", "innings", "side") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "balls" ADD CONSTRAINT "balls_gameId_side_strikerPosition_fkey" FOREIGN KEY ("gameId", "side", "strikerPosition") REFERENCES "players"("gameId", "side", "position") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_gameId_innings_over_fkey" FOREIGN KEY ("gameId", "innings", "over") REFERENCES "overs"("gameId", "innings", "over") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "chat_attempts" ADD CONSTRAINT "chat_attempts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "chat" ADD CONSTRAINT "chat_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "matches"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "chat" ADD CONSTRAINT "chat_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "commentary" ADD CONSTRAINT "commentary_matchId_seq_fkey" FOREIGN KEY ("matchId", "seq") REFERENCES "balls"("matchId", "seq") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "outbox" ADD CONSTRAINT "outbox_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "matches"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- A channel keeps its cursor across games. Only one contest and innings can be live.
CREATE UNIQUE INDEX games_one_active ON games ("matchId") WHERE state = 'ACTIVE';
CREATE UNIQUE INDEX innings_one_active ON innings ("gameId") WHERE state = 'ACTIVE';
CREATE INDEX commentary_due ON commentary ("availableAt", "leaseUntil") WHERE state <> 'DONE';
CREATE INDEX outbox_due ON outbox ("availableAt", "leaseUntil") WHERE "publishedAt" IS NULL;

ALTER TABLE users ADD CHECK ("emailNormalized" = lower(btrim("emailNormalized")));
ALTER TABLE matches ADD CHECK ("lastSeq" BETWEEN 0 AND 9007199254740991);

ALTER TABLE games
    ADD CHECK (cycle >= 1),
    ADD CHECK (
        (state = 'ACTIVE' AND "endedAt" IS NULL AND result IS NULL) OR
        (state = 'FINISHED' AND "endedAt" IS NOT NULL AND result IS NOT NULL AND result IN ('A','B','TIE'))
    );

ALTER TABLE sides ADD CHECK (side IN ('A','B'));
ALTER TABLE players ADD CHECK (position BETWEEN 1 AND 11);

ALTER TABLE innings
    ADD CHECK ((innings = 1 AND side = 'A') OR (innings = 2 AND side = 'B')),
    ADD CHECK (runs >= 0 AND wickets BETWEEN 0 AND 10 AND "legalBalls" BETWEEN 0 AND 30),
    ADD CHECK ((target IS NOT NULL) = (innings = 2 AND state <> 'WAITING') AND target > 0),
    ADD CHECK ("endSeq" BETWEEN 1 AND 9007199254740991),
    ADD CHECK ("endReason" IN ('TARGET_REACHED','ALL_OUT','OVERS_COMPLETE')),
    ADD CHECK (state IN ('ACTIVE','WAITING','CLOSED')),
    ADD CHECK (state <> 'WAITING' OR (innings = 2 AND runs = 0 AND wickets = 0 AND "legalBalls" = 0)),
    ADD CHECK ((state = 'CLOSED') = ("endSeq" IS NOT NULL) AND (state = 'CLOSED') = ("endReason" IS NOT NULL)),
    ADD CHECK ((state = 'ACTIVE') = ("strikerPosition" IS NOT NULL)
           AND (state = 'ACTIVE') = ("partnerPosition" IS NOT NULL)
           AND "strikerPosition" <> "partnerPosition");

ALTER TABLE overs
    ADD CHECK ("over" BETWEEN 1 AND 5 AND "legalBalls" BETWEEN 0 AND 6 AND runs >= 0),
    ADD CHECK (
        (state IN ('PENDING','VOID') AND "firstSeq" IS NULL AND "lastSeq" IS NULL AND "legalBalls" = 0 AND runs = 0) OR
        (state IN ('STARTED','SETTLED') AND "firstSeq" IS NOT NULL AND "lastSeq" IS NOT NULL
          AND 1 <= "firstSeq" AND "firstSeq" <= "lastSeq" AND "lastSeq" <= 9007199254740991)
    ),
    ADD CHECK (state <> 'STARTED' OR "legalBalls" < 6),
    ADD CHECK ("actualBucket" IS NOT DISTINCT FROM
        CASE WHEN state <> 'SETTLED' THEN NULL WHEN runs <= 5 THEN '0-5' WHEN runs <= 10 THEN '6-10' ELSE '11+' END);

ALTER TABLE balls
    ADD CHECK (seq BETWEEN 1 AND 9007199254740991),
    ADD CHECK ("formatVersion" > 0 AND jsonb_typeof("afterJson") = 'object'),
    ADD CHECK (
        (kind = 'LEGAL' AND "batRuns" IN (0,1,2,3,4,6) AND extras = 0 AND NOT wicket) OR
        (kind = 'WICKET' AND "batRuns" = 0 AND extras = 0 AND wicket) OR
        (kind IN ('WIDE','NO_BALL') AND "batRuns" = 0 AND extras = 1 AND NOT wicket)
    );

ALTER TABLE predictions ADD CHECK (bucket IN ('0-5','6-10','11+'));
ALTER TABLE chat ADD CHECK (char_length(btrim(text)) BETWEEN 1 AND 500);

ALTER TABLE commentary
    ADD CHECK (attempts >= 0 AND state IN ('QUEUED','LEASED','RETRY','DONE')),
    ADD CHECK ((state = 'LEASED') = ("leaseUntil" IS NOT NULL) AND (state = 'LEASED') = ("leaseToken" IS NOT NULL)),
    ADD CHECK ((state = 'DONE') = (line IS NOT NULL) AND (state = 'DONE') = ("completedAt" IS NOT NULL));

ALTER TABLE outbox
    ADD CHECK (attempts >= 0 AND kind IN ('ball','leaderboard','chat','commentary')),
    ADD CHECK (("leaseUntil" IS NULL) = ("leaseToken" IS NULL));

-- Enforce append-only history even when local development uses the migration owner.
CREATE FUNCTION reject_history_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Match history is immutable';
END;
$$;
CREATE TRIGGER immutable_balls BEFORE UPDATE OR DELETE OR TRUNCATE ON balls
    FOR EACH STATEMENT EXECUTE FUNCTION reject_history_change();
CREATE TRIGGER immutable_players BEFORE UPDATE OR DELETE ON players
    FOR EACH ROW EXECUTE FUNCTION reject_history_change();
CREATE TRIGGER immutable_sides BEFORE UPDATE OR DELETE ON sides
    FOR EACH ROW EXECUTE FUNCTION reject_history_change();

COMMIT;
