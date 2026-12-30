const MAX_VERSION = 15;
const FORMAT_LEVEL_M = 0b00;

const ECC_CODEWORDS_PER_BLOCK = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24];
const ECC_BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10];
const TOTAL_CODEWORDS = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346, 404, 466, 532, 581, 655];
const ALIGNMENT_POSITIONS: readonly (readonly number[])[] = [
    [],
    [],
    [6, 18],
    [6, 22],
    [6, 26],
    [6, 30],
    [6, 34],
    [6, 22, 38],
    [6, 24, 42],
    [6, 26, 46],
    [6, 28, 50],
    [6, 30, 54],
    [6, 32, 58],
    [6, 34, 62],
    [6, 26, 46, 66],
    [6, 26, 48, 70]
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
    let value = 1;
    for (let index = 0; index < 255; index += 1) {
        GF_EXP[index] = value;
        GF_LOG[value] = index;
        value <<= 1;
        if (value & 0x100) value ^= 0x11d;
    }
    for (let index = 255; index < 512; index += 1) GF_EXP[index] = GF_EXP[index - 255] ?? 0;
}

function tableValue(table: ArrayLike<number>, index: number): number {
    return table[index] ?? 0;
}

function gfMultiply(left: number, right: number): number {
    if (left === 0 || right === 0) return 0;
    return GF_EXP[tableValue(GF_LOG, left) + tableValue(GF_LOG, right)] ?? 0;
}

function rsGenerator(degree: number): number[] {
    let polynomial = [1];
    for (let index = 0; index < degree; index += 1) {
        const next = new Array<number>(polynomial.length + 1).fill(0);
        const root = GF_EXP[index] ?? 0;
        for (let term = 0; term < polynomial.length; term += 1) {
            const coefficient = polynomial[term] ?? 0;
            next[term] = (next[term] ?? 0) ^ coefficient;
            next[term + 1] = (next[term + 1] ?? 0) ^ gfMultiply(coefficient, root);
        }
        polynomial = next;
    }
    return polynomial;
}

function rsRemainder(data: number[], generator: number[]): number[] {
    const degree = generator.length - 1;
    const result = new Array<number>(degree).fill(0);
    for (const byte of data) {
        const factor = byte ^ (result[0] ?? 0);
        result.shift();
        result.push(0);
        if (factor === 0) continue;
        for (let index = 0; index < degree; index += 1) {
            result[index] = (result[index] ?? 0) ^ gfMultiply(generator[index + 1] ?? 0, factor);
        }
    }
    return result;
}

function dataCodewordsFor(version: number): number {
    return (
        tableValue(TOTAL_CODEWORDS, version) -
        tableValue(ECC_CODEWORDS_PER_BLOCK, version) * tableValue(ECC_BLOCKS, version)
    );
}

function countBitsFor(version: number): number {
    return version < 10 ? 8 : 16;
}

function selectVersion(byteLength: number): number {
    for (let version = 1; version <= MAX_VERSION; version += 1) {
        const neededBits = 4 + countBitsFor(version) + byteLength * 8;
        if (neededBits <= dataCodewordsFor(version) * 8) return version;
    }
    throw new Error('Text is too long for a QR code.');
}

function encodeCodewords(bytes: Uint8Array, version: number): number[] {
    const capacityBits = dataCodewordsFor(version) * 8;
    const bits: number[] = [];
    const push = (value: number, length: number): void => {
        for (let index = length - 1; index >= 0; index -= 1) bits.push((value >>> index) & 1);
    };
    push(0b0100, 4);
    push(bytes.length, countBitsFor(version));
    for (const byte of bytes) push(byte, 8);
    push(0, Math.min(4, capacityBits - bits.length));
    while (bits.length % 8 !== 0) bits.push(0);
    const codewords: number[] = [];
    for (let index = 0; index < bits.length; index += 8) {
        let byte = 0;
        for (let offset = 0; offset < 8; offset += 1) byte = (byte << 1) | (bits[index + offset] ?? 0);
        codewords.push(byte);
    }
    for (let pad = 0xec; codewords.length < dataCodewordsFor(version); pad ^= 0xec ^ 0x11) {
        codewords.push(pad);
    }
    return codewords;
}

function interleave(codewords: number[], version: number): number[] {
    const blockCount = tableValue(ECC_BLOCKS, version);
    const eccLength = tableValue(ECC_CODEWORDS_PER_BLOCK, version);
    const generator = rsGenerator(eccLength);
    const shortBlockLength = Math.floor(codewords.length / blockCount);
    const shortBlockCount = blockCount - (codewords.length % blockCount);
    const dataBlocks: number[][] = [];
    const eccBlocks: number[][] = [];
    let offset = 0;
    for (let block = 0; block < blockCount; block += 1) {
        const length = shortBlockLength + (block < shortBlockCount ? 0 : 1);
        const data = codewords.slice(offset, offset + length);
        offset += length;
        dataBlocks.push(data);
        eccBlocks.push(rsRemainder(data, generator));
    }
    const result: number[] = [];
    for (let index = 0; index < shortBlockLength + 1; index += 1) {
        for (const block of dataBlocks) {
            if (index < block.length) result.push(block[index] ?? 0);
        }
    }
    for (let index = 0; index < eccLength; index += 1) {
        for (const block of eccBlocks) result.push(block[index] ?? 0);
    }
    return result;
}

function maskBit(mask: number, x: number, y: number): boolean {
    switch (mask) {
        case 0:
            return (x + y) % 2 === 0;
        case 1:
            return y % 2 === 0;
        case 2:
            return x % 3 === 0;
        case 3:
            return (x + y) % 3 === 0;
        case 4:
            return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
        case 5:
            return ((x * y) % 2) + ((x * y) % 3) === 0;
        case 6:
            return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
        default:
            return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
    }
}

function formatBits(mask: number): number {
    const data = (FORMAT_LEVEL_M << 3) | mask;
    let remainder = data;
    for (let index = 0; index < 10; index += 1) {
        remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
    }
    return ((data << 10) | remainder) ^ 0x5412;
}

function versionBits(version: number): number {
    let remainder = version;
    for (let index = 0; index < 12; index += 1) {
        remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25);
    }
    return (version << 12) | remainder;
}

function penaltyScore(modules: boolean[][]): number {
    const size = modules.length;
    let score = 0;
    const lineScore = (line: boolean[]): number => {
        let total = 0;
        let run = 1;
        for (let index = 1; index <= line.length; index += 1) {
            if (index < line.length && line[index] === line[index - 1]) {
                run += 1;
                continue;
            }
            if (run >= 5) total += 3 + (run - 5);
            run = 1;
        }
        const text = line.map((dark) => (dark ? '1' : '0')).join('');
        for (const pattern of ['00001011101', '10111010000']) {
            let found = text.indexOf(pattern);
            while (found !== -1) {
                total += 40;
                found = text.indexOf(pattern, found + pattern.length);
            }
        }
        return total;
    };
    for (let row = 0; row < size; row += 1) {
        score += lineScore(modules[row] ?? []);
        score += lineScore(modules.map((line) => line[row] ?? false));
    }
    for (let y = 0; y < size - 1; y += 1) {
        for (let x = 0; x < size - 1; x += 1) {
            const value = modules[y]?.[x];
            if (
                value !== undefined &&
                value === modules[y]?.[x + 1] &&
                value === modules[y + 1]?.[x] &&
                value === modules[y + 1]?.[x + 1]
            ) {
                score += 3;
            }
        }
    }
    let dark = 0;
    for (const line of modules) for (const module of line) if (module) dark += 1;
    const total = size * size;
    const deviants = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
    if (deviants > 0) score += deviants * 10;
    return score;
}

export function qrMatrix(text: string): boolean[][] {
    const bytes = new TextEncoder().encode(text);
    const version = selectVersion(bytes.length);
    const size = 17 + version * 4;
    const modules: boolean[][] = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
    const isFunction: boolean[][] = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
    const setModule = (x: number, y: number, dark: boolean, reserve: boolean): void => {
        if (x < 0 || y < 0 || x >= size || y >= size) return;
        if (modules[y]) modules[y][x] = dark;
        if (reserve && isFunction[y]) isFunction[y][x] = true;
    };
    for (let index = 0; index < size; index += 1) {
        setModule(6, index, index % 2 === 0, true);
        setModule(index, 6, index % 2 === 0, true);
    }
    const drawFinder = (centerX: number, centerY: number): void => {
        for (let dy = -4; dy <= 4; dy += 1) {
            for (let dx = -4; dx <= 4; dx += 1) {
                const distance = Math.max(Math.abs(dx), Math.abs(dy));
                setModule(centerX + dx, centerY + dy, distance !== 2 && distance !== 4, true);
            }
        }
    };
    drawFinder(3, 3);
    drawFinder(size - 4, 3);
    drawFinder(3, size - 4);
    const positions = ALIGNMENT_POSITIONS[version] ?? [];
    const last = positions.at(-1);
    for (const centerY of positions) {
        for (const centerX of positions) {
            const overlappingFinder =
                (centerX === 6 && centerY === 6) ||
                (centerX === 6 && centerY === last) ||
                (centerX === last && centerY === 6);
            if (overlappingFinder) continue;
            for (let dy = -2; dy <= 2; dy += 1) {
                for (let dx = -2; dx <= 2; dx += 1) {
                    setModule(centerX + dx, centerY + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1, true);
                }
            }
        }
    }
    for (let index = 0; index <= 5; index += 1) setModule(8, index, false, true);
    setModule(8, 7, false, true);
    setModule(8, 8, false, true);
    setModule(7, 8, false, true);
    for (let index = 9; index < 15; index += 1) setModule(14 - index, 8, false, true);
    for (let index = 0; index < 8; index += 1) setModule(size - 1 - index, 8, false, true);
    for (let index = 8; index < 15; index += 1) setModule(8, size - 15 + index, false, true);
    setModule(8, size - 8, true, true);
    if (version >= 7) {
        const bits = versionBits(version);
        for (let index = 0; index < 18; index += 1) {
            const dark = ((bits >>> index) & 1) === 1;
            const a = size - 11 + (index % 3);
            const b = Math.floor(index / 3);
            setModule(a, b, dark, true);
            setModule(b, a, dark, true);
        }
    }
    const codewords = interleave(encodeCodewords(bytes, version), version);
    const totalBits = codewords.length * 8;
    let bitIndex = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
        if (right === 6) right = 5;
        for (let vertical = 0; vertical < size; vertical += 1) {
            for (let step = 0; step < 2; step += 1) {
                const x = right - step;
                const upward = ((right + 1) & 2) === 0;
                const y = upward ? size - 1 - vertical : vertical;
                if (isFunction[y]?.[x]) continue;
                let dark = false;
                if (bitIndex < totalBits) {
                    const byte = codewords[bitIndex >>> 3] ?? 0;
                    dark = ((byte >>> (7 - (bitIndex & 7))) & 1) === 1;
                }
                if (modules[y]) modules[y][x] = dark;
                bitIndex += 1;
            }
        }
    }
    const applyMask = (mask: number): void => {
        for (let y = 0; y < size; y += 1) {
            for (let x = 0; x < size; x += 1) {
                const row = modules[y];
                if (row && !isFunction[y]?.[x] && maskBit(mask, x, y)) row[x] = !row[x];
            }
        }
        const bits = formatBits(mask);
        const draw = (x: number, y: number, index: number): void => {
            if (modules[y]) modules[y][x] = ((bits >>> index) & 1) === 1;
        };
        for (let index = 0; index <= 5; index += 1) draw(8, index, index);
        draw(8, 7, 6);
        draw(8, 8, 7);
        draw(7, 8, 8);
        for (let index = 9; index < 15; index += 1) draw(14 - index, 8, index);
        for (let index = 0; index < 8; index += 1) draw(size - 1 - index, 8, index);
        for (let index = 8; index < 15; index += 1) draw(8, size - 15 + index, index);
        const darkModuleRow = modules[size - 8];
        if (darkModuleRow) darkModuleRow[8] = true;
    };
    let bestMask = 0;
    let bestScore = Number.POSITIVE_INFINITY;
    for (let mask = 0; mask < 8; mask += 1) {
        applyMask(mask);
        const score = penaltyScore(modules);
        if (score < bestScore) {
            bestScore = score;
            bestMask = mask;
        }
        applyMask(mask);
    }
    applyMask(bestMask);
    return modules;
}

export function qrSvg(text: string, quietZone = 4): string {
    const modules = qrMatrix(text);
    const size = modules.length + quietZone * 2;
    const segments: string[] = [];
    for (let y = 0; y < modules.length; y += 1) {
        for (let x = 0; x < modules.length; x += 1) {
            if (modules[y]?.[x]) segments.push(`M${x + quietZone},${y + quietZone}h1v1h-1z`);
        }
    }
    return (
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="QR code">` +
        `<rect width="${size}" height="${size}" fill="#ffffff"/>` +
        `<path d="${segments.join('')}" fill="#000000"/>` +
        `</svg>`
    );
}
