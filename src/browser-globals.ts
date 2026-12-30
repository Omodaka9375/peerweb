import { Buffer } from 'buffer';
import process from 'process';

Object.assign(globalThis, { Buffer, process });

if (!('global' in globalThis)) Object.assign(globalThis, { global: globalThis });
