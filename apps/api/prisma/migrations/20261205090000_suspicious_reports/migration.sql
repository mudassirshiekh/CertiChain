CREATE TABLE "suspicious_reports" (
    "id" UUID NOT NULL,
    "certificate_id" UUID,
    "institution_id" UUID,
    "subject_hash" CHAR(64) NOT NULL,
    "reporter_hash" CHAR(64) NOT NULL,
    "reason" VARCHAR(30) NOT NULL,
    "note" VARCHAR(300),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "suspicious_reports_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "suspicious_reports_certificate_id_created_at_idx" ON "suspicious_reports"("certificate_id", "created_at");
CREATE INDEX "suspicious_reports_subject_hash_idx" ON "suspicious_reports"("subject_hash");
CREATE INDEX "suspicious_reports_reporter_hash_created_at_idx" ON "suspicious_reports"("reporter_hash", "created_at");
ALTER TABLE "suspicious_reports" ADD CONSTRAINT "suspicious_reports_certificate_id_fkey" FOREIGN KEY ("certificate_id") REFERENCES "certificates"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "suspicious_reports" ADD CONSTRAINT "suspicious_reports_reason_check" CHECK ("reason" IN ('MODIFIED_PDF','UNEXPECTED_CERTIFICATE','WRONG_DETAILS','OTHER'));
