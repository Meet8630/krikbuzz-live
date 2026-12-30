-- Existing channels keep their cursor, schedule and history. Each receives its own seed.
ALTER TABLE matches ADD COLUMN "simulationSeed" INTEGER NOT NULL
    DEFAULT floor(random() * 2147483648)::integer CHECK ("simulationSeed" >= 0);
