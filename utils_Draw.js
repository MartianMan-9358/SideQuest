// primDraw.js — Drop-in primitives for unified rendering
// Place after utils_Gen.js; ctx must be bound globally before use
//(SHD) incorporate the primitive drawing functions incrementally and opportunistically.

"use strict";

/**
 * Unified options for all draw primitives
 * Defaults ensure no ctx state leakage between calls
 */
function _defaultOpts() {
    return {
        fill: null,          // null skips fill, or any color/gradient/pattern
        stroke: null,        // null skips stroke
        lineWidth: 1,
        alpha: 1.0,
        shadow: false,       // disables shadowBlur to reduce overdraw cost
        lineDash: null       // [5, 5] for dashed lines
    };
}

function _applyOpts(opts) {
    if (opts.alpha !== 1.0) {
        ctx.save();
        ctx.globalAlpha = opts.alpha;
    }
    if (opts.fill) ctx.fillStyle = opts.fill;
    if (opts.stroke) {
        ctx.strokeStyle = opts.stroke;
        ctx.lineWidth = opts.lineWidth;
        if (opts.lineDash) ctx.setLineDash(opts.lineDash);
        else ctx.setLineDash([]);
    }
    // opts.shadow=false ensures no lingering shadowBlur from other funcs
    ctx.shadowBlur = 0;
    ctx.shadowColor = "transparent";
}

function _revertOpts(hasAlpha) {
    if (hasAlpha) {
        ctx.globalAlpha = 1.0;
        ctx.restore();
    }
}

/**
 * drawRect(x, y, w, h, opts)
 * Fill and/or stroke a rectangle. All args in pixels unless noted.
 */
function drawRect(x, y, w, h, opts = {}) {
    const _opts = { ..._defaultOpts(), ...opts };
    const hasAlpha = _opts.alpha !== 1.0;

    if (_opts.alpha !== 1.0) ctx.save();
    ctx.globalAlpha = _opts.alpha;

    if (_opts.fill) {
        ctx.fillStyle = _opts.fill;
        ctx.fillRect(x, y, w, h);
    }
    if (_opts.stroke) {
        ctx.strokeStyle = _opts.stroke;
        ctx.lineWidth = _opts.lineWidth;
        if (_opts.lineDash) ctx.setLineDash(_opts.lineDash);
        ctx.strokeRect(x, y, w, h);
    }
    ctx.setLineDash([]);
    if (hasAlpha) ctx.restore();
}

/**
 * drawCircle(x, y, r, opts)
 * Centered circle in pixels.
 */
function drawCircle(x, y, r, opts = {}) {
    const _opts = { ..._defaultOpts(), ...opts };
    const hasAlpha = _opts.alpha !== 1.0;

    if (hasAlpha) ctx.save();
    ctx.globalAlpha = _opts.alpha;

    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    if (_opts.fill) {
        ctx.fillStyle = _opts.fill;
        ctx.fill();
    }
    if (_opts.stroke) {
        ctx.strokeStyle = _opts.stroke;
        ctx.lineWidth = _opts.lineWidth;
        ctx.stroke();
    }

    if (hasAlpha) ctx.restore();
}

/**
 * drawEllipse(x, y, rx, ry, rotRad, opts)
 * Centered ellipse, rotated (radians).
 */
function drawEllipse(x, y, rx, ry, rotRad = 0, opts = {}) {
    const _opts = { ..._defaultOpts(), ...opts };
    const hasAlpha = _opts.alpha !== 1.0;

    if (hasAlpha) ctx.save();
    ctx.globalAlpha = _opts.alpha;

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rotRad);
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    if (_opts.fill) {
        ctx.fillStyle = _opts.fill;
        ctx.fill();
    }
    if (_opts.stroke) {
        ctx.strokeStyle = _opts.stroke;
        ctx.lineWidth = _opts.lineWidth;
        ctx.stroke();
    }
    ctx.restore();
    if (hasAlpha) ctx.restore();
}

/**
 * drawPolygon(pts, opts)
 * pts is array of [tileCol, tileRow] pairs. Converts to pixels internally.
 */
function drawPolygon(pts, opts = {}) {
    if (!pts || pts.length < 3) return;
    const _opts = { ..._defaultOpts(), ...opts };
    const hasAlpha = _opts.alpha !== 1.0;

    if (hasAlpha) ctx.save();
    ctx.globalAlpha = _opts.alpha;

    // Reuse existing buildPathFromPoints logic (from graphics.js)
    ctx.beginPath();
    ctx.moveTo(txToPx(pts[0][0]), tyToPx(pts[0][1]));
    for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(txToPx(pts[i][0]), tyToPx(pts[i][1]));
    }
    ctx.closePath();

    if (_opts.fill) {
        ctx.fillStyle = _opts.fill;
        ctx.fill();
    }
    if (_opts.stroke) {
        ctx.strokeStyle = _opts.stroke;
        ctx.lineWidth = _opts.lineWidth;
        ctx.stroke();
    }

    if (hasAlpha) ctx.restore();
}

/**
 * drawLabel(text, x, y, opts)
 * Text label in tiles or pixels. x/y in tiles by default unless pixel:true.
 */
function drawLabel(text, x, y, opts = {}) {
    if (!text || !ctx) return;
    const _opts = {
        color: "#ffffff",
        font: "14px monospace",
        align: "center",
        baseline: "middle",
        pixel: false,    // true = x,y are already pixels
        alpha: 1.0
    };
    Object.assign(_opts, opts);

    const hasAlpha = _opts.alpha !== 1.0;
    if (hasAlpha) ctx.save();
    ctx.globalAlpha = _opts.alpha;

    ctx.fillStyle = _opts.color;
    ctx.font = _opts.font;
    ctx.textAlign = _opts.align;
    ctx.textBaseline = _opts.baseline;

    const px = _opts.pixel ? x : txToPx(x);
    const py = _opts.pixel ? y : tyToPx(y);

    ctx.fillText(text, px, py);
    if (hasAlpha) ctx.restore();
}

/**
 * drawSpriteTile(atlas, img, key, tx, ty, opts)
 * Replaces drawSprite + safeDrawSprite. tile coordinates.
 * opts: alpha, rotation (radians), scaleOverride {dw, dh}
 */
function drawSpriteTile(atlas, img, key, tx, ty, opts = {}) {
    if (!ctx || !atlas || !img) return;
    const _opts = {
        alpha: 1.0,
        rotation: 0,
        scaleOverride: null
    };
    Object.assign(_opts, opts);

    const info = atlas[key];
    if (!info) {
        console.warn(`[drawSpriteTile] Key "${key}" not found`);
        return;
    }

    const hasAlpha = _opts.alpha !== 1.0;
    if (hasAlpha) ctx.save();
    ctx.globalAlpha = _opts.alpha;

    if (_opts.rotation !== 0) {
        ctx.save();
        ctx.translate(txToPx(tx) + TILE_SIZE / 2, tyToPx(ty) + TILE_SIZE / 2);
        ctx.rotate(_opts.rotation);
        ctx.translate(-(txToPx(tx) + TILE_SIZE / 2), -(tyToPx(ty) + TILE_SIZE / 2));
    }

    const ov = _opts.scaleOverride;
    const dw = (ov && ov.dw != null) ? ov.dw : info.dw;
    const dh = (ov && ov.dh != null) ? ov.dh : info.dh;

    ctx.drawImage(
        img,
        info.sx, info.sy, info.sw, info.sh,
        txToPx(tx), tyToPx(ty),
        dw * TILE_SIZE, dh * TILE_SIZE
    );

    if (_opts.rotation !== 0) ctx.restore();
    if (hasAlpha) ctx.restore();
}

/**
 * drawSpritePx(img, frame, px, py, wTiles, hTiles, opts)
 * Pixel-coord sprite (rotation, alpha). w/h in tiles, outputs pixels.
 * frame = {sx, sy, sw, sh} from atlas or raw source rect
 */
function drawSpritePx(img, frame, px, py, wTiles, hTiles, opts = {}) {
    if (!ctx || !img || !frame) return;
    const _opts = {
        alpha: 1.0,
        rotation: 0
    };
    Object.assign(_opts, opts);

    const hasAlpha = _opts.alpha !== 1.0;
    if (hasAlpha) ctx.save();
    ctx.globalAlpha = _opts.alpha;

    const drawW = wTiles * TILE_SIZE;
    const drawH = hTiles * TILE_SIZE;

    if (_opts.rotation !== 0) {
        ctx.save();
        ctx.translate(px + drawW / 2, py + drawH / 2);
        ctx.rotate(_opts.rotation);
        ctx.translate(-(px + drawW / 2), -(py + drawH / 2));
    }

    if (typeof frame === 'string') {
        // atlas key lookup
        const info = GENERAL_SPRITE_ATLAS[frame] || LOCKS_KEYS_SPRITE_ATLAS[frame];
        if (info) {
            ctx.drawImage(
                img, info.sx, info.sy, info.sw, info.sh, px, py, drawW, drawH
            );
        }
    } else {
        // raw source rect
        ctx.drawImage(img, frame.sx, frame.sy, frame.sw, frame.sh, px, py, drawW, drawH);
    }

    if (_opts.rotation !== 0) ctx.restore();
    if (hasAlpha) ctx.restore();
}


/**
 * Safely draws a sprite from any atlas with null guards
 * @param {CanvasRenderingContext2D} ctx - Target context
 * @param {Object} atlasObj - Atlas dictionary (e.g., GENERAL_SPRITE_ATLAS)
 * @param {HTMLImageElement} img - Source image asset
 * @param {string} atlasKey - Key in atlas object
 * @param {number} tx - Target tile X
 * @param {number} ty - Target tile Y
 * @param {number} [overrideW] - Optional override width (tiles)
 * @param {number} [overrideH] - Optional override height (tiles)
 */
function safeDrawSprite(ctx, atlasObj, img, atlasKey, tx, ty, overrideW, overrideH) {
    if (!ctx || !atlasObj || !img) return;
    
    const spriteInfo = atlasObj[atlasKey];
    if (!spriteInfo) {
        console.warn(`[SpriteAtlas] Key "${atlasKey}" not found`);
        return;
    }
    
    const w = (overrideW != null) ? overrideW : spriteInfo.dw;
    const h = (overrideH != null) ? overrideH : spriteInfo.dh;
    
    ctx.drawImage(
        img,
        spriteInfo.sx, spriteInfo.sy, spriteInfo.sw, spriteInfo.sh,
        txToPx(tx), tyToPx(ty),
        w * TILE_SIZE, h * TILE_SIZE
    );
}


/**
 * Center-anchored sprite blit — replaces manual "-drawW/2" arithmetic
 * in drawPlayer, drawPhase2Locks, and drawPhase2Keys.
 */
function drawSpriteCentered(img, frame, cx, cy, drawW, drawH) {
    if (!ctx || !img) return;
    const info = (typeof frame === 'string')
        ? (GENERAL_SPRITE_ATLAS[frame] || LOCKS_KEYS_SPRITE_ATLAS[frame])
        : frame;
    if (frame && !info) {
        console.warn("[drawSpriteCentered] Unknown frame:", frame);
        return;
    }
    if (info) {
        ctx.drawImage(
            img, info.sx, info.sy, info.sw, info.sh,
            cx - drawW / 2, cy - drawH / 2, drawW, drawH
        );
    } else {
        ctx.drawImage(img, cx - drawW / 2, cy - drawH / 2, drawW, drawH);
    }
}
