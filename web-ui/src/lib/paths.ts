import path from 'path';

export const dataDir = () => process.env.DATA_DIR || path.join(process.cwd(), 'data');
export const downloadsDir = () => path.join(dataDir(), 'downloads');
export const downloadUrl = (name: string) => `/api/downloads/${encodeURIComponent(name)}`;
export const jobsDir = () => path.join(dataDir(), 'jobs');
export const voicesDir = () => path.join(dataDir(), 'voices');
