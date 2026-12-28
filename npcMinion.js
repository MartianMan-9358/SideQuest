// npcMinion.js — Phase 3 BBEG Minions (4× invulnerable arena guardians)
"use strict";

function segmentIntersectsExpandedRect(x0, y0, x1, y1, rx, ry, rw, rh) {
    let t0 = 0, t1 = 1;
    const dx = x1 - x0, dy = y1 - y0;
    const checks = [
        [-dx, x0 - rx],
        [ dx, rx + rw - x0],
        [-dy, y0 - ry],
        [ dy, ry + rh - y0]
    ];
    for (let i = 0; i < 4; i++) {
        const p = checks[i][0], q = checks[i][1];
        if (p === 0) {
            if (q < 0) return false;
        } else {
            const r = q / p;
            if (p < 0) {
                if (r > t1) return false;
                if (r > t0) t0 = r;
            } else {
                if (r < t0) return false;
                if (r < t1) t1 = r;
            }
        }
    }
    return t0 <= t1;
}

function snapAngleToOctant(rad) {

    const octant = Math.round(rad / (TAU / 8));
    return normalizeAngle(octant * (TAU / 8));
}

function computeSpawnFacing(roomObj) {
    const DIR_FACING = [0.75 * TAU, 0, 0.25 * TAU, 0.5 * TAU]; // [DIR_N, DIR_E, DIR_S, DIR_W]
    if (roomObj && Array.isArray(roomObj.gates)) {
        for (let dir = 0; dir < 4; dir++) {
            if (roomObj.gates[dir] !== 0) return DIR_FACING[dir];
        }
    }
    return 0;
}


function pickRelayMinion(roomObj, targetPc) {
    if (!roomObj || !Array.isArray(roomObj.NPCs) || !targetPc) return null;
    let best = null;
    let bestD = Infinity;
    for (let i = 0; i < roomObj.NPCs.length; i++) {
        const n = roomObj.NPCs[i];
        if (!n || n.npcType !== 'bbegMinion' || !n.active || n.aiState === 'dead') continue;
        if (n.getPriority1Target(roomObj)) continue;
        const d = getSquaredDistance(n.x, n.y, targetPc.x, targetPc.y);
        if (d < bestD) {
            bestD = d;
            best = n;
        }
    }
    return best;
}

class BBEGMinion extends NPC {
    constructor(roomObj, sid) {
        const tile = BBEG_MINION.SPAWN_TILES[sid];
        const rc = flatToRC(tile, TILE_COUNT);
        const startC = getTileCenterPx(rc.col, rc.row);

        super(roomObj, startC.x, startC.y, 'bbegMinion');
        this.sid = sid;
        this.allowedTiles = new Set((BBEG_MINION.ALLOWED_TILES && BBEG_MINION.ALLOWED_TILES[sid]) || []);
        this.bodyRadius = BBEG_MINION.BODY_RADIUS; // 24px for walls/barriers; this.radius stays 36px for shots

        this.spawnTile = tile;
        this.spawnX = startC.x;
        this.spawnY = startC.y;
        this.tx = rc.col;
        this.ty = rc.row;

        this.variantKey = BBEG_MINION.VARIANTS[sid];
        this.spriteKey = BBEG_MINION.SPRITES[sid];
        this.aiState = 'awake';
        this.useDescriptor = true;
        this.uid = makeItemUid(roomObj.index, 'bbegMinion' + sid, 'MINION');

        this.doorFacing = computeSpawnFacing(roomObj);
        this.facing = this.doorFacing;

        const swtRc = flatToRC(PHASE_3_BBEG_SWITCH_CONFIG[sid].swt, TILE_COUNT);
        const swtC = getTileCenterPx(swtRc.col, swtRc.row);
        this.swtX = swtC.x;
        this.swtY = swtC.y;

        this.combatPhase = 'post'; // 'p1' | 'p2' | 'p3' | 'post'
        this.p1AlertUntil = 0;
        this.fireTimer = 0;
        this.retaliateTarget = null;
        this.move = null;


        // Initialize every descriptor extra before first publish (RTDB rejects undefined)
        this.px0 = startC.x;
        this.py0 = startC.y;
        this.px1 = startC.x;
        this.py1 = startC.y;
        this.turnState = null;
        this.turnFs = this.facing;
        this.turnDa = 0;
        this.turnFv = BBEG_MINION.TURN_RATE;
        this.turnFt0 = 0;
    }

    getRenderLayer() { return 'actor'; }
    isContainerOpened() { return true; }
    isTileAllowed(tx, ty) {
        if (this.allowedTiles.size === 0) return true;
        return this.allowedTiles.has(rcToFlat(tx, ty, TILE_COUNT));
    }

    //getBlockerShape() { return createCircle(this.x, this.y, this.radius); }
    getBlockerShape() { return null; }
    applyDamage() {} // Invulnerable defense-in-depth

    onRemoteHit(byUid) {
        if (this.aiState === 'dead' || !this.active) return;
        if (byUid) this.retaliateTarget = byUid;
    }

    onProjectileHit(proj, canDealDamage) {
        if (this.aiState === 'dead' || !this.active) return { consumed: false };
        if (proj.ownerType === 'NPC') return { consumed: false };

        triggerAudioFx('menuSelect2', 0.35, this.roomId);

        const shooterUid = (proj.ownerID === 'local' && GameState.player) ? GameState.player.uid : proj.ownerID;

        if (canDealDamage) {
            this.retaliateTarget = shooterUid;
        } else if (proj.ownerID === 'local' && typeof reportNpcHitToAuthority === 'function') {
            reportNpcHitToAuthority(this.roomId, this.uid, 0);
        }
        return { consumed: true };
    }

    // ---- Priority #1 Target Check ----
    getPriority1Target(roomObj) {
        const now = serverNow();
        const switchOn = isBBEGSwitchOn(this.sid);
        let nearPc = null;
        let nearDist = Infinity;

        forEachPlayerInRoom(roomObj.roomId, (p) => {
            if (!p || !p.active || p.isPetrified || p.isFrozen || p.isTrapped) return;
            const dSwt = getDistance(p.x, p.y, this.swtX, this.swtY);
            if (dSwt <= BBEG_MINION.SWITCH_AGGRO_RADIUS) {
                const dSelf = getSquaredDistance(this.x, this.y, p.x, p.y);
                if (dSelf < nearDist) {
                    nearDist = dSelf;
                    nearPc = p;
                }
            }
        });

        if (switchOn || nearPc) {
            this.p1AlertUntil = now + (BBEG_MINION.P1_AGGRO_SEC * 1000);
        }

        if (now >= this.p1AlertUntil) return null;
        return nearPc || this.findNearestPC(roomObj);
    }


    // ---- Bundled Turn -> Glide Movement ----
    startTurnGlide(dstPx, dstPy) {
        const dx = dstPx - this.x;
        const dy = dstPy - this.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 4) return;

        const targetAng = snapAngleToOctant(Math.atan2(dy, dx));
        const arc = shortestAngleDelta(this.facing, targetAng);
        const speed = MOVEMENT.SPEED * BBEG_MINION.MOVE_SPEED_MULT;
        const wuMs = Math.round((Math.abs(arc) / BBEG_MINION.TURN_RATE) * 1000);
        const moveMs = Math.round((dist / speed) * 1000);

        this.turnState = null;
        this.px0 = Math.round(this.x);
        this.py0 = Math.round(this.y);
        this.px1 = Math.round(dstPx);
        this.py1 = Math.round(dstPy);
        this.turnFs = this.facing;
        this.turnDa = arc;
        this.turnFv = BBEG_MINION.TURN_RATE;
        this.turnFt0 = serverNow();

        this.move = {
            fromTx: this.tx, fromTy: this.ty,
            fx: this.tx, fy: this.ty,
            tx: pxToTx(dstPx), ty: pyToTy(dstPy),

            t0: this.turnFt0,
            wu: wuMs,
            dur: wuMs + moveMs,
            ln: true,
            px0: this.px0, py0: this.py0,
            px1: this.px1, py1: this.py1,
            fromAng: this.facing,
            toAng: targetAng,
            arc: arc
        };
    }

    cancelMove() {
        if (!this.move) return;
        this.move = null;
        this.px0 = Math.round(this.x);
        this.py0 = Math.round(this.y);
        this.px1 = this.px0;
        this.py1 = this.py0;
        this.turnFs = this.facing;
        this.turnDa = 0;
        publishNpcDescriptor(this, this.roomId);
    }

    advanceMove(nowMs) {
        const m = this.move;
        if (!m) return;

        const elapsedMs = Math.max(0, nowMs - m.t0);
        if (elapsedMs < m.wu) {
            const tTurn = m.wu > 0 ? (elapsedMs / m.wu) : 1;
            this.facing = normalizeAngle(m.fromAng + m.arc * tTurn);
            return;
        }

        this.facing = m.toAng;
        const moveDur = Math.max(1, m.dur - m.wu);
        const p = clamp((elapsedMs - m.wu) / moveDur, 0, 1);
        this.x = lerp(m.px0, m.px1, p);
        this.y = lerp(m.py0, m.py1, p);
        this.cx = this.x;
        this.cy = this.y;
        this.tx = pxToTx(this.x);
        this.ty = pyToTy(this.y);

        if (p >= 1) {
            this.move = null;
            this.px0 = this.px1;
            this.py0 = this.py1;
            this.turnFs = this.facing;
            this.turnDa = 0;
        }
    }

    // ---- Minion-Owned Wide-Corridor & BBEG-Shield Line-of-Sight Check ----
    hasClearShot(roomObj, pc) {
        if (!pc) return false;
        const dx = pc.x - this.x;
        const dy = pc.y - this.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 1) return true;

        // 1. Check against the BBEG's rotating shield ring
        const shield = roomObj.bbegShield;
        if (shield && !shield.isDead()) {
            const sc = shield.getCenter();
            const shieldR = (typeof BBEG_SHIELD !== 'undefined' ? BBEG_SHIELD.OUTER_RADIUS : 112) + 10;
            if (segmentCircleIntersection(this.x, this.y, pc.x, pc.y, sc.x, sc.y, shieldR).length > 0) {
                return false;
            }
        }

        // 2. Exact continuous swept-circle vs barrier AABB check (prevents diagonal corner clipping)
        const pad = 12; // proj.radius (10px) + 2px safety margin
        const barriers = roomObj.barriers || [];
        for (let i = 0; i < barriers.length; i++) {
            const b = barriers[i];
            if (segmentIntersectsExpandedRect(this.x, this.y, pc.x, pc.y, b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2)) {
                return false;
            }
        }
        return true;

    }

        
    // ---- Pursuit Step Picker (Direct Pixel Glide -> Shield-Aware BFS findTilePath) ----
    pickPursuitStep(roomObj, targetX, targetY, preferNearSpawn) {
        const goalTx = pxToTx(targetX);
        const goalTy = pyToTy(targetY);

        if (this.isTileAllowed(goalTx, goalTy) &&
            this.isPixelGlideClear(roomObj, this.x, this.y, targetX, targetY)) {
            return { x: targetX, y: targetY };
        }

        const shield = roomObj.bbegShield;
        const sc = shield ? shield.getCenter() : null;
        const minShieldDist = (typeof BBEG_SHIELD !== 'undefined' ? BBEG_SHIELD.OUTER_RADIUS : 112) + (this.bodyRadius || this.radius) + 4;

        // Temporarily mark tiles overlapping the BBEG shield ring as barriers so BFS routes around it
        const origBarriers = roomObj.barriers || [];
        let tempBarriers = origBarriers;
        if (sc) {
            tempBarriers = origBarriers.slice();
            for (let ty = 1; ty <= 12; ty++) {
                for (let tx = 1; tx <= 12; tx++) {
                    const tc = getTileCenterPx(tx, ty);
                    if (getDistance(tc.x, tc.y, sc.x, sc.y) < minShieldDist) {
                        tempBarriers.push(createRect(txToPx(tx), tyToPx(ty), TILE_SIZE, TILE_SIZE));
                    }
                }
            }
        }

        roomObj.barriers = tempBarriers;
        const path = findTilePath(roomObj, this.tx, this.ty, goalTx, goalTy, this, {
            allowDiagonal: true,
            ignoreFountains: true
        });
        roomObj.barriers = origBarriers;

        if (Array.isArray(path) && path.length > 0) {
            // Walk backward from the furthest BFS waypoint inside ALLOWED_TILES to glide as far as possible
            for (let i = path.length - 1; i >= 0; i--) {
                if (!this.isTileAllowed(path[i].tx, path[i].ty)) continue;
                const wpC = getTileCenterPx(path[i].tx, path[i].ty);
                if (this.isPixelGlideClear(roomObj, this.x, this.y, wpC.x, wpC.y)) {
                    return { x: wpC.x, y: wpC.y };
                }
            }
            // If sub-tile offset clipped a corner, center on the current tile first
            const curC = getTileCenterPx(this.tx, this.ty);
            if (this.isTileAllowed(this.tx, this.ty) && getDistance(this.x, this.y, curC.x, curC.y) > 4) {
                return { x: curC.x, y: curC.y };
            }
        }

        // Octant flank scan fallback (clamped to ALLOWED_TILES)
        let best = null;
        let bestScore = Infinity;
        for (let oct = 0; oct < 8; oct++) {
            const ang = oct * (TAU / 8);
            const cx = this.x + Math.cos(ang) * TILE_SIZE * 1.5;
            const cy = this.y + Math.sin(ang) * TILE_SIZE * 1.5;
            if (!this.isTileAllowed(pxToTx(cx), pyToTy(cy))) continue;
            if (!this.isPixelGlideClear(roomObj, this.x, this.y, cx, cy)) continue;
            const anchorX = preferNearSpawn ? this.spawnX : targetX;
            const anchorY = preferNearSpawn ? this.spawnY : targetY;
            const score = getSquaredDistance(cx, cy, anchorX, anchorY);
            if (score < bestScore) {
                bestScore = score;
                best = { x: cx, y: cy };
            }
        }
        return best;
    }


    // ---- Host Simulation Update (P1 -> P2 -> P3 -> P4) ----
    update(dt, roomObj) {
        if (!this.active || this.aiState === 'dead') return;
        this.tickTimers(dt);
        this.fireTimer = Math.max(0, this.fireTimer - dt);

        const now = serverNow();
        this.advanceMove(now);


        // 1. PRIORITY #1 — Switch Defense
        const p1Target = this.getPriority1Target(roomObj);
        if (p1Target) {
            if (this.combatPhase === 'post') this.cancelMove();
            this.combatPhase = 'p1';
            this.retaliateTarget = null;
            this.turnState = null;

            if (this.hasClearShot(roomObj, p1Target)) {
                this.cancelMove();
                this.facing = snapAngleToOctant(Math.atan2(p1Target.y - this.y, p1Target.x - this.x));
                if (this.fireTimer <= 0) {
                    this.fireShot(roomObj, p1Target, this.variantKey);
                    this.fireTimer = BBEG_MINION.FIRE_INTERVAL_SEC;
                }
            } else if (!this.move) {
                const step = this.pickPursuitStep(roomObj, p1Target.x, p1Target.y, true);
                if (step) this.startTurnGlide(step.x, step.y);
            }
            return;
        }
        
        // 2. PRIORITY #2 — Group Boss Defense (Dynamic Relay)
        const alertTarget = (now < (roomObj.minionAlertUntil || 0))
            ? this.resolveAttackerUid(roomObj.minionAlertTarget, roomObj)
            : null;

        if (alertTarget && pickRelayMinion(roomObj, alertTarget) === this) {
            if (this.combatPhase === 'post') this.cancelMove();
            this.combatPhase = 'p2';
            this.retaliateTarget = null;
            this.turnState = null;

            if (this.hasClearShot(roomObj, alertTarget) && this.fireTimer <= 0) {
                this.facing = snapAngleToOctant(Math.atan2(alertTarget.y - this.y, alertTarget.x - this.x));
                this.fireShot(roomObj, alertTarget, this.variantKey);
                this.fireTimer = BBEG_MINION.FIRE_INTERVAL_SEC;
            }

            if (!this.move) {
                const step = this.pickPursuitStep(roomObj, alertTarget.x, alertTarget.y, false);
                if (step) this.startTurnGlide(step.x, step.y);
            }
            return;
        } else if (this.combatPhase === 'p2') {
            this.cancelMove();
        }

        // 3. PRIORITY #3 — Personal Retaliation
        if (this.retaliateTarget && !this.move) {
            if (this.combatPhase === 'post') this.cancelMove();
            const shooter = this.resolveAttackerUid(this.retaliateTarget, roomObj);
            this.retaliateTarget = null;
            if (shooter) {
                this.combatPhase = 'p3';
                const targetAng = snapAngleToOctant(Math.atan2(shooter.y - this.y, shooter.x - this.x));
                const arc = shortestAngleDelta(this.facing, targetAng);
                this.turnFs = this.facing;
                this.turnDa = arc;
                this.turnFv = BBEG_MINION.TURN_RATE;
                this.turnFt0 = now;
                this.turnState = {
                    t0: now,
                    fromAng: this.facing,
                    arc: arc,
                    durMs: Math.round((Math.abs(arc) / BBEG_MINION.TURN_RATE) * 1000),
                    target: shooter
                };
                publishNpcDescriptor(this, this.roomId);
                return;
            }
        }

        if (this.turnState) {
            this.combatPhase = 'p3';
            const el = Math.max(0, now - this.turnState.t0);
            const prog = this.turnState.durMs > 0 ? clamp(el / this.turnState.durMs, 0, 1) : 1;
            this.facing = normalizeAngle(this.turnState.fromAng + this.turnState.arc * prog);
            if (prog >= 1) {
                if (this.turnState.target && this.turnState.target.active) {
                    this.fireShot(roomObj, this.turnState.target, this.variantKey);
                }
                this.turnState = null;
                this.turnFs = this.facing;
                this.turnDa = 0;
                this.combatPhase = 'post';
                publishNpcDescriptor(this, this.roomId);
            }
            return;
        }

        // 4. PRIORITY #4 — Return to Spawn (Idle Fallback, hold arrival facing)
        this.combatPhase = 'post';
        const distFromSpawn = getDistance(this.x, this.y, this.spawnX, this.spawnY);
        if (distFromSpawn > 4) {
            if (!this.move) {
                const step = this.pickPursuitStep(roomObj, this.spawnX, this.spawnY, true);
                if (step) this.startTurnGlide(step.x, step.y);
            }
        } else if (this.x !== this.spawnX || this.y !== this.spawnY) {
            this.x = this.spawnX;
            this.y = this.spawnY;
            this.cx = this.spawnX;
            this.cy = this.spawnY;
            this.px0 = this.px1 = Math.round(this.spawnX);
            this.py0 = this.py1 = Math.round(this.spawnY);
            this.turnFs = this.facing;
            this.turnDa = 0;
            publishNpcDescriptor(this, this.roomId);
        }


    }

    // ---- Network Descriptor & Guest Replay ----
    describeMove() {
        const m = this.move;
        if (!m) return null;
        const startTx = (typeof m.fromTx === 'number') ? m.fromTx : this.tx;
        const startTy = (typeof m.fromTy === 'number') ? m.fromTy : this.ty;
        return {
            fx: startTx, fy: startTy,
            toTx: startTx, toTy: startTy,
            startTs: m.t0,
            windupMs: m.wu,
            durationMs: m.dur,
            ln: true
        };
    }


    getNpcPoseExtras() {
        return {
            px0: this.px0,
            py0: this.py0,
            px1: this.px1,
            py1: this.py1,
            fs: this.turnFs,
            da: this.turnDa,
            fv: this.turnFv,
            ft0: this.turnFt0
        };
    }

    applyNpcDescriptor(d) {
        if (!d || typeof d.t0 !== 'number') return;
        if (d.ts < (this.lastAdoptTs || 0)) return;
        if (this._lastSegTs === d.ts && this._lastSegT0 === d.t0) return;
        this._lastSegTs = d.ts;
        this._lastSegT0 = d.t0;
        this.lastAdoptTs = d.ts;


        if (d.s && d.s !== 'dead') this.aiState = d.s;
        if (typeof d.tx === 'number') { this.tx = d.tx; this.ty = d.ty; }

        const px0 = (typeof d.px0 === 'number') ? d.px0 : this.x;
        const py0 = (typeof d.py0 === 'number') ? d.py0 : this.y;
        const px1 = (typeof d.px1 === 'number') ? d.px1 : px0;
        const py1 = (typeof d.py1 === 'number') ? d.py1 : py0;
        const fs  = (typeof d.fs  === 'number') ? d.fs  : this.facing;
        const da  = (typeof d.da  === 'number') ? d.da  : 0;
        const fv  = (typeof d.fv  === 'number') ? d.fv  : BBEG_MINION.TURN_RATE;
        const ft0 = (typeof d.ft0 === 'number') ? d.ft0 : d.t0;

        if (px0 === px1 && py0 === py1) {
            this.x = px1; this.y = py1; this.cx = px1; this.cy = py1;
            this.move = null;
            if (da !== 0 && ft0 > 0) {
                this.turnState = {
                    t0: ft0, fromAng: fs, arc: da,
                    durMs: Math.round((Math.abs(da) / fv) * 1000)
                };
            } else {
                this.turnState = null;
                this.facing = fs;
            }
            return;
        }

        this.turnState = null;
        this.move = {
            fromTx: pxToTx(px0),
            fromTy: pyToTy(py0),
            t0: d.t0,
            wu: d.wu || 0,
            dur: clamp(d.dur, 80, 5000),
            px0: px0, py0: py0, px1: px1, py1: py1,
            fromAng: fs,
            toAng: snapAngleToOctant(Math.atan2(py1 - py0, px1 - px0)),
            arc: da
        };

    }

    updateRemoteVisuals(dt, roomObj) {
        if (typeof sampleBufferedNpcPose === 'function') sampleBufferedNpcPose(this);
        const now = serverNow() - NPC_RENDER_DELAY_MS;
        if (this.move) {
            this.advanceMove(now);
        } else if (this.turnState) {
            const el = Math.max(0, now - this.turnState.t0);
            const prog = this.turnState.durMs > 0 ? clamp(el / this.turnState.durMs, 0, 1) : 1;
            this.facing = normalizeAngle(this.turnState.fromAng + this.turnState.arc * prog);
            if (prog >= 1) this.turnState = null;
        }
    }


    // ---- 3-Layer Composite Rendering ----
    draw() {
        if (this.aiState === 'dead' || !this.active) return;

        // Layer 1 (Bottom Aura): 30px full-circle disk with radial pulse waves using NPC_1
        drawAnnularShieldVisual(
            this.x, this.y,
            0, BBEG_MINION.AURA_OUTER_R,
            0, TAU,
            SHIELD_PALETTES.NPC_1,
            serverNow() / 1000,
            1.0, false
        );

        // Layer 2 (Color Underlay) & Layer 3 (Top "Minon" Overlay), rotated to this.facing
        const colorInfo = GENERAL_SPRITE_ATLAS[this.spriteKey];
        const topInfo   = GENERAL_SPRITE_ATLAS[BBEG_MINION.OVERLAY];
        const w = topInfo.dw * TILE_SIZE;
        const h = topInfo.dh * TILE_SIZE;

        ctx.save();
        ctx.translate(this.x, this.y);
        ctx.rotate(this.facing);

        if (colorInfo) {
            drawSpriteCentered(Assets.images.sprites, colorInfo, 0, 0, w, h);
        }
        drawSpriteCentered(Assets.images.sprites, topInfo, 0, 0, w, h);

        ctx.restore();
    }

}
