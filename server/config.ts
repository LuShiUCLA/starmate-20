import path from 'path';

export const APP_VERSION = '0.1.0';

export const EXPECTED_KB = {
  version: '2026.12.15-1',
  sha256: '9e7f445debe627ce8a90c9fca1ae1c6ba846cb8e1032cfdfee19db1aaa7b93ae',
} as const;

export const CHAT_MODEL = 'gemini-4-hydrogen';
export const VERIFIER_MODEL = 'gemini-decision-1';

export const SELFCHECK_BUILD_ENABLED = true;
export const NEARBY_ENABLED = true;

export const KB_PATH = path.resolve(process.cwd(), 'data/starmate_knowledge_base.json');
export const BUILD_RESULTS_PATH = path.resolve(process.cwd(), '.selfcheck-build-results.json');
