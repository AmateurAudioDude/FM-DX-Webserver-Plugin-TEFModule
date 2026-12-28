/*
    Fourier transform for sizes that only have 2, 3 and 5 as factors (Stockham).
*/

'use strict';

function getFactors(size) {
    const factors = [];
    for (const factor of [4, 2, 3, 5]) {
        while (size % factor === 0) {
            factors.push(factor);
            size /= factor;
        }
    }
    if (size !== 1) throw new Error('Size not possible');
    return factors;
}

const [C3, S3] = [Math.cos(2 * Math.PI / 3), Math.sin(2 * Math.PI / 3)];
const [C5, S5] = [Math.cos(2 * Math.PI / 5), Math.sin(2 * Math.PI / 5)];
const [D5, T5] = [Math.cos(4 * Math.PI / 5), Math.sin(4 * Math.PI / 5)];

module.exports = (size) => {
    const factors = getFactors(size);
    const cos = Float32Array.from({ length: size }, (value, i) => Math.cos(2 * Math.PI * i / size));
    const sin = Float32Array.from({ length: size }, (value, i) => -Math.sin(2 * Math.PI * i / size));
    const otherRe = new Float32Array(size), otherIm = new Float32Array(size);
    const aRe = new Float64Array(5), aIm = new Float64Array(5), bRe = new Float64Array(5), bIm = new Float64Array(5);

    // The result takes the place of the values
    return (re, im) => {
        let [xr, xi, yr, yi] = [re, im, otherRe, otherIm];
        let stride = 1, rest = size;
        for (const factor of factors) {
            const part = rest / factor, jump = stride * part;
            for (let p = 0; p < part; p++) {
                const w1 = p * stride, w2 = 2 * w1, w3 = 3 * w1;
                const c1 = cos[w1], s1 = sin[w1], c2 = cos[w2 % size], s2 = sin[w2 % size], c3 = cos[w3 % size], s3 = sin[w3 % size];
                const from = stride * p, to = stride * factor * p;
                if (factor === 4) {
                    for (let q = 0; q < stride; q++) {
                        const i0 = from + q, i1 = i0 + jump, i2 = i1 + jump, i3 = i2 + jump;
                        const ar = xr[i0] + xr[i2], ai = xi[i0] + xi[i2], br = xr[i0] - xr[i2], bi = xi[i0] - xi[i2];
                        const cr = xr[i1] + xr[i3], ci = xi[i1] + xi[i3], dr = xi[i1] - xi[i3], di = xr[i3] - xr[i1];
                        const o = to + q;
                        yr[o] = ar + cr;
                        yi[o] = ai + ci;
                        const er = br + dr, ei = bi + di, fr = ar - cr, fi = ai - ci, gr = br - dr, gi = bi - di;
                        yr[o + stride] = er * c1 - ei * s1;
                        yi[o + stride] = er * s1 + ei * c1;
                        yr[o + 2 * stride] = fr * c2 - fi * s2;
                        yi[o + 2 * stride] = fr * s2 + fi * c2;
                        yr[o + 3 * stride] = gr * c3 - gi * s3;
                        yi[o + 3 * stride] = gr * s3 + gi * c3;
                    }
                } else if (factor === 2) {
                    for (let q = 0; q < stride; q++) {
                        const i0 = from + q, i1 = i0 + jump, o = to + q;
                        const dr = xr[i0] - xr[i1], di = xi[i0] - xi[i1];
                        yr[o] = xr[i0] + xr[i1];
                        yi[o] = xi[i0] + xi[i1];
                        yr[o + stride] = dr * c1 - di * s1;
                        yi[o + stride] = dr * s1 + di * c1;
                    }
                } else {
                    for (let q = 0; q < stride; q++) {
                        for (let k = 0; k < factor; k++) {
                            aRe[k] = xr[from + q + k * jump];
                            aIm[k] = xi[from + q + k * jump];
                        }
                        if (factor === 3) {
                            const sr = aRe[1] + aRe[2], si = aIm[1] + aIm[2], dr = (aRe[1] - aRe[2]) * S3, di = (aIm[1] - aIm[2]) * S3;
                            bRe[0] = aRe[0] + sr;
                            bIm[0] = aIm[0] + si;
                            const mr = aRe[0] + C3 * sr, mi = aIm[0] + C3 * si;
                            bRe[1] = mr + di;
                            bIm[1] = mi - dr;
                            bRe[2] = mr - di;
                            bIm[2] = mi + dr;
                        } else {
                            const s1r = aRe[1] + aRe[4], s1i = aIm[1] + aIm[4], s2r = aRe[2] + aRe[3], s2i = aIm[2] + aIm[3];
                            const d1r = aRe[1] - aRe[4], d1i = aIm[1] - aIm[4], d2r = aRe[2] - aRe[3], d2i = aIm[2] - aIm[3];
                            bRe[0] = aRe[0] + s1r + s2r;
                            bIm[0] = aIm[0] + s1i + s2i;
                            const mr = aRe[0] + C5 * s1r + D5 * s2r, mi = aIm[0] + C5 * s1i + D5 * s2i;
                            const nr = aRe[0] + D5 * s1r + C5 * s2r, ni = aIm[0] + D5 * s1i + C5 * s2i;
                            const ur = S5 * d1r + T5 * d2r, ui = S5 * d1i + T5 * d2i, vr = T5 * d1r - S5 * d2r, vi = T5 * d1i - S5 * d2i;
                            bRe[1] = mr + ui;
                            bIm[1] = mi - ur;
                            bRe[4] = mr - ui;
                            bIm[4] = mi + ur;
                            bRe[2] = nr + vi;
                            bIm[2] = ni - vr;
                            bRe[3] = nr - vi;
                            bIm[3] = ni + vr;
                        }
                        yr[to + q] = bRe[0];
                        yi[to + q] = bIm[0];
                        for (let k = 1; k < factor; k++) {
                            const c = cos[k * w1 % size], s = sin[k * w1 % size], o = to + q + k * stride;
                            yr[o] = bRe[k] * c - bIm[k] * s;
                            yi[o] = bRe[k] * s + bIm[k] * c;
                        }
                    }
                }
            }
            [xr, xi, yr, yi] = [yr, yi, xr, xi];
            rest = part;
            stride *= factor;
        }
        if (xr !== re) {
            re.set(xr);
            im.set(xi);
        }
    };
};
