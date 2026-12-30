import { describe, expect, it } from 'vitest';
import { qrMatrix, qrSvg } from '../../src/qr';

describe('QR encoder', () => {
    it('produces a square module matrix with a finder pattern', () => {
        const matrix = qrMatrix('https://peerweb.network/ad1bbd3d9ea46e7e19941371a7a052cd48d62ecd');
        expect(matrix.length).toBeGreaterThanOrEqual(21);
        expect(matrix.every((row) => row.length === matrix.length)).toBe(true);
        expect(matrix[0]?.[0]).toBe(true);
        expect(matrix[6]?.[6]).toBe(true);
    });

    it('grows with payload length', () => {
        const short = qrMatrix('hi').length;
        const long = qrMatrix(`https://peerweb.network/${'a'.repeat(40)}`).length;
        expect(long).toBeGreaterThan(short);
    });

    it('renders an svg with a matching viewBox', () => {
        const svg = qrSvg('https://peerweb.network/test');
        expect(svg.startsWith('<svg')).toBe(true);
        expect(svg).toContain('viewBox="0 0 ');
    });
});
