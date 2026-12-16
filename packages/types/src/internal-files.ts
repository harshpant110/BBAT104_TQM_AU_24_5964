/**
 * RestroFlow keeps two kinds of uploaded files apart:
 *  - public pictures (logo, hero, website photos, menu photos, customer-screen adverts) under /api/uploads/;
 *  - internal files (waste evidence photos) that only signed-in staff with the right permission can open,
 *    served by an authenticated endpoint and never from the public uploads path.
 */
export const INTERNAL_FILE_URL = /^\/api\/v1\/internal-files\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpe?g|png|gif)$/;

/** A public upload path: a plain file name directly in the public uploads folder. */
export const PUBLIC_UPLOAD_URL = /^\/api\/uploads\/[A-Za-z0-9-]+\.(jpe?g|png|webp|gif)$/;
