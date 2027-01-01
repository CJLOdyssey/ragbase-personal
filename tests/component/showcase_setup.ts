import '@/app/globals.css';
import { afterEach } from 'vitest';
import { cleanupShowcase } from './showcase_harness';

afterEach(() => {
  cleanupShowcase();
});
