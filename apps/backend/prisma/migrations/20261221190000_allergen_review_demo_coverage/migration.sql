-- DEMO ONLY: a review that also confirms, for synthetic demo data, that the allergens a
-- declaration leaves UNKNOWN were not declared. Source results stay UNKNOWN; only the
-- demo review script sets it. Existing append-only triggers still apply.
ALTER TABLE "allergen_reviews" ADD COLUMN "demoCoverage" BOOLEAN NOT NULL DEFAULT false;
