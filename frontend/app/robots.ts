import type { MetadataRoute } from 'next';
// /pay and /dashboard stay crawlable on purpose: crawlers must fetch them to see their noindex header.
export default function robots(): MetadataRoute.Robots { return { rules: { userAgent: '*', allow: '/', disallow: '/api/' } }; }
