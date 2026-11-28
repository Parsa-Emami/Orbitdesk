# apps/api/src/modules/work-items

Requests, tasks, comments, deadlines and approvals.

## Attachment storage

`storage-adapter.ts` implements the shared `ObjectStorageAdapter` contract with local disk storage for `STORAGE_DRIVER=stub` and S3-compatible storage for `STORAGE_DRIVER=s3`. The S3 adapter uses the validated environment settings, native AWS credentials or paired static keys, optional custom endpoints, and path-style addressing. It signs five-minute PUT URLs for the declared MIME type and exact size (1 byte through 10 MB).

`attachments.service.ts` checks Workspace access before issuing an upload target or reading file bytes. S3 downloads return through the existing authenticated API; there is no public download route. Only missing S3 objects become `404`; other storage failures become sanitized `503` errors. Configure bucket CORS for PUT from the exact web origin and keep the bucket private. Presigned upload URLs are bearer capabilities and should not be logged or shared.
