CREATE INDEX CONCURRENTLY "Submission_problemId_userId_status_idx"
ON "Submission"("problemId", "userId", "status") WHERE ("sampleOnly" = false AND "isReferenceSolution" = false);
