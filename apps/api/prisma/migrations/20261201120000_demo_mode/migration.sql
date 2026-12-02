-- Sandbox (Demo Mode) institutions: set only by the server at registration while DEMO_MODE_ENABLED is on
ALTER TABLE "institutions" ADD COLUMN "is_demo" BOOLEAN NOT NULL DEFAULT false;
