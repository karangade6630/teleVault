import { Buffer } from 'buffer';
import process from 'process';

const g = globalThis as Record<string, unknown>;
if (!g.global) g.global = globalThis;
if (!g.Buffer) g.Buffer = Buffer;
if (!g.process) g.process = process;
