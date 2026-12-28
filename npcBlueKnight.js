// npcBlueKnight.js — Phase 3 Blue Knight (FIFO damage-tracking guardian)
"use strict";

/**
 * Spec summary:
 *  - Spawns at the 4 outer-edge rooms (W/E/N/S by grid midpoint).
 *  - HP = 2 × player count at spawn; hard 1 HP damage cap per projectile hit.
 *  - FIFO tracking list (capacity = playerCount − 1): tracked shooters become
 *    immune-source-only for the Knight — no, they cannot damage it anymore.
 *  - Idle: figure-8 BFS patrol over PATROL_TILES at 0.5× PC speed.
 *  - Hit by untracked PC: TAU/12 bubble nova; enters pursuit vs last attacker.
 *  - Pursuit: chase + fire 3-laser fan (0, ±0.0182 rad) on clear LOS.
 *  - Rendering: Layer 1 subdivided aura disk (per-character palettes,
 *    sectors = trackedUids.length, skip if 0) + Layer 2 "BlueKnight" sprite.
 *  - Drop item: TBD wand — placeholder reserved via this.drop seam.
 */


const BK_ABSENT_GRACE_MS = 60000;   // tab-minimize tolerance before a player counts as gone

function collectBlueKnightParticipants() {
    const out = {};
    if (typeof LobbyState !== 'undefined' && Array.isArray(LobbyState.cachedPlayerList)) {
        for (let i = 0; i < LobbyState.cachedPlayerList.length; i++) {
            const p = LobbyState.cachedPlayerList[i];
            if (p && p.uid && p.confirmed !== false) out[p.uid] = true;
        }
    }
    if (Object.keys(out).length === 0 && GameState.player && GameState.player.uid) {
        out[GameState.player.uid] = true;
    }
    return out;
}

class BlueKnight extends NPC {
    constructor(roomObj, slotId) {
        const rc = flatToRC(BLUE_KNIGHT.SPAWN_TILE, TILE_COUNT);
        const c = getTileCenterPx(rc.col, rc.row);
        super(roomObj, c.x, c.y, 'blueKnight');
        this.slotId = slotId;
        this.uid = makeItemUid(roomObj.index, 'blueKnight', 'BK' + slotId);
        this.tx = rc.col;
        this.ty = rc.row;

        this.aiState = 'idle';
        this.useDescriptor = true;

        this.participants = collectBlueKnightParticipants();  // latched roster (HP + FIFO capacity)
        this.absentSince = {};                                // uid → serverNow() when absence began

        this.hp = 2 * Object.keys(this.participants).length;
        this.maxHp = this.hp;

        this.trackedUids = [];      // FIFO — capacity = participants − 1
        this.lastAttackerUid = null;
        this.attackerTargetsById = {};   // [NEW vs other AI] uid → {x, y, char} at hit time

        this.patrolIdx = 0;
        this.fireTimer = 0;
        this.glide = null;
        this.attackWindup = 0;

        const spawnHex = BLUE_KNIGHT.SPAWN_TILE.toString(16).toUpperCase().padStart(2, '0');
        this.drop = new WandPickup(roomObj.index, spawnHex, slotId);
    }


    getRenderLayer()  { return 'actor'; }
    getBlockerShape() { return null; }
    isContainerOpened() { return this.aiState === 'dead'; }
    getReservedTile() { return this.glide ? { tx: this.glide.toTx, ty: this.glide.toTy } : null; }

    // ---------- pose sync (CSV string extras; prefix bk* avoids collisions) ----------
    getNpcPoseExtras() {
        return {
            bkTrk: this.trackedUids.join(','),
            bkAtt: this.lastAttackerUid || '',
            bkMaxHp: this.maxHp
        };
    }

    applyPoseExtras(d) {
        if (typeof d.bkTrk === 'string') this.trackedUids = d.bkTrk ? d.bkTrk.split(',') : [];
        if (typeof d.bkAtt === 'string') this.lastAttackerUid = d.bkAtt || null;
        if (typeof d.bkMaxHp === 'number') this.maxHp = d.bkMaxHp;
    }

    // ---------- FIFO capacity (latched to participants; shrinks only on confirmed leave) ----------
    getTrackingCapacity() {
        return Math.max(0, Object.keys(this.participants).length - 1);
    }

    reconcileParticipants() {
        const now = serverNow();
        const roster = (typeof LobbyState !== 'undefined' && Array.isArray(LobbyState.cachedPlayerList))
            ? LobbyState.cachedPlayerList : null;

        for (const uid in this.participants) {
            if (GameState.player && uid === GameState.player.uid) { delete this.absentSince[uid]; continue; }

            const stillInRoster = roster ? roster.some(p => p && p.uid === uid) : true;
            const prof = (typeof GAME_PLAYERS_LIST !== 'undefined') ? GAME_PLAYERS_LIST[uid] : null;
            const absent = !stillInRoster || (prof && prof.active === false);

            if (!absent) { delete this.absentSince[uid]; continue; }
            if (this.absentSince[uid] === undefined) { this.absentSince[uid] = now; continue; }
            if (stillInRoster && (now - this.absentSince[uid] < BK_ABSENT_GRACE_MS)) continue;

            delete this.participants[uid];   // confirmed gone → capacity shrinks
            delete this.absentSince[uid];
        }
    }

    syncTrackingCapacity() {
        const maxTracked = this.getTrackingCapacity();
        let trimmed = false;
        while (this.trackedUids.length > maxTracked) {
            this.trackedUids.shift();   // FIFO: drop OLDEST first
            trimmed = true;
        }
        if (this.attackerTargetsById) {
            for (const k in this.attackerTargetsById) {
                if (this.trackedUids.indexOf(k) === -1) delete this.attackerTargetsById[k];
            }
        }
        return trimmed;
    }

    recordAttackerHit(attackerUid) {
        if (!attackerUid) return;
        const maxTracked = this.getTrackingCapacity();
        if (maxTracked > 0) {
            const existing = this.trackedUids.indexOf(attackerUid);
            if (existing !== -1) this.trackedUids.splice(existing, 1);
            while (this.trackedUids.length >= maxTracked) this.trackedUids.shift();
            this.trackedUids.push(attackerUid);
        }
        this.lastAttackerUid = attackerUid;
    }

    // ---------- Damage gate ----------
    applyDamage(amount, byUid) {
        if (this.aiState === 'dead' || !this.active) return;

        // Re-evaluate capacity first: a confirmed leaver may have freed space.
        this.reconcileParticipants();
        this.syncTrackingCapacity();

        if (byUid && this.trackedUids.indexOf(byUid) !== -1) {
            triggerAudioFx('menuSelect2', 0.35, this.roomId);
            const roomObj = this.getRoomObj();
            if (roomObj) this.fireArrowSpread(roomObj);
            return;                                // immune to damage, still fires arrow nova
        }

        this.hp = Math.max(0, this.hp - Math.min(1, amount || 1));  // hard 1 HP cap
        this.flashTimer = this.hitFlashDuration;

        if (byUid) this.recordAttackerHit(byUid);

        if (this.hp <= 0) {
            this.die();                            // base NPC: onDeath → broadcastNpcDeath → drop
            return;
        }

        // Pursuit + arrow nova
        if (this.aiState === 'idle') this.transitionTo('awake');
        const roomObj = this.getRoomObj();
        if (roomObj) this.fireArrowSpread(roomObj);

        // Descriptor flush is handled by processNpcEventSnapshot's touchNpcDescriptor —
        // do NOT publish here (would clobber pose extras mid-glide).
    }

    onRemoteHit(byUid) {
        if (this.aiState === 'dead' || !this.active) return;
        this.flashTimer = this.hitFlashDuration;
        // Guests get authoritative tracking list via descriptor; no local mutation.
        if (byUid && this.trackedUids.indexOf(byUid) !== -1) {
            triggerAudioFx('menuSelect2', 0.35, this.roomId);
        }
    }

    onProjectileHit(proj, canDealDamage) {
        if (this.aiState === 'dead' || !this.active) return { consumed: false };
        if (proj.ownerType === 'NPC' || proj.ownerType === 'TRAP') return { consumed: false };

        const shooterUid = (proj.ownerID === 'local' && GameState.player)
            ? GameState.player.uid : proj.ownerID;

        if (this.trackedUids.indexOf(shooterUid) !== -1) {
            triggerAudioFx('menuSelect2', 0.35, this.roomId);
            return { consumed: true };             // absorbed, 0 damage
        }

        if (canDealDamage) {
            this.applyDamage(1, shooterUid);       // host authoritative path
        } else {
            this.flashTimer = this.hitFlashDuration;
            if (proj.ownerID === 'local' && typeof reportNpcHitToAuthority === 'function') {
                reportNpcHitToAuthority(this.roomId, this.uid, 1);
            }
        }
        return { consumed: true };
    }

    // ---------- Attacks ----------
    // ---------- Attacks ----------
    fireArrowSpread(roomObj) {
        if (isNetworkReady() && !isHostClient()) return;
        const variant = PROJECTILE_VARIANTS.arrow;
        const spawnR = this.radius + 4;
        for (let i = 0; i < BLUE_KNIGHT.BUBBLE_COUNT; i++) {
            const ang = (TAU / BLUE_KNIGHT.BUBBLE_COUNT) * i;
            const proj = new Projectile(roomObj.index,
                this.x + Math.cos(ang) * spawnR,
                this.y + Math.sin(ang) * spawnR,
                Math.cos(ang) * variant.speed, Math.sin(ang) * variant.speed,
                'npc:' + this.uid, 'NPC', variant, 'arrow');
            proj.state = 3;
            roomObj.projectiles.push(proj);
            broadcastProjectileSpawn(proj, roomObj.roomId, roomObj.index);
        }
        triggerAudioFx('swoosh', 0.55, roomObj.roomId);
    }

    fireLaserFan(roomObj, pc) {
        if (isNetworkReady() && !isHostClient()) return;
        const variant = PROJECTILE_VARIANTS.laserBlind;
        const baseAng = Math.atan2(pc.y - this.y, pc.x - this.x);
        const offsets = [0, BLUE_KNIGHT.LASER_SPREAD_RAD, -BLUE_KNIGHT.LASER_SPREAD_RAD];
        const spawnR = this.radius + 4;
        for (let i = 0; i < offsets.length; i++) {
            const ang = baseAng + offsets[i];
            const proj = new Projectile(roomObj.index,
                this.x + Math.cos(ang) * spawnR,
                this.y + Math.sin(ang) * spawnR,
                Math.cos(ang) * variant.speed, Math.sin(ang) * variant.speed,
                'npc:' + this.uid, 'NPC', variant, 'laserBlind');
            proj.state = 3;
            roomObj.projectiles.push(proj);
            broadcastProjectileSpawn(proj, roomObj.roomId, roomObj.index);
        }
        triggerAudioFx('laser', 0.45, roomObj.roomId);
    }


    // ---------- Movement ----------
    startGlide(toTx, toTy) {
        const to = getTileCenterPx(toTx, toTy);
        const dist = getDistance(this.x, this.y, to.x, to.y) || TILE_SIZE;
        const speed = MOVEMENT.SPEED * BLUE_KNIGHT.MOVE_SPEED_MULT;  // 0.5× PC speed
        this.glide = {
            t: 0,
            startTs: serverNow(),
            duration: dist / speed,
            fromTx: this.tx, fromTy: this.ty,
            fromX: this.x, fromY: this.y,
            toX: to.x, toY: to.y,
            toTx: toTx, toTy: toTy
        };
    }

    advanceGlide(dt) {
        const g = this.glide;
        if (!g) return;
        g.t = Math.min(1, g.t + dt / g.duration);
        this.x = lerp(g.fromX, g.toX, g.t);
        this.y = lerp(g.fromY, g.toY, g.t);
        this.cx = this.x; this.cy = this.y;
        if (g.t >= 1) {
            this.tx = g.toTx;
            this.ty = g.toTy;
            this.glide = null;
        }
    }

    describeMove() {
        const g = this.glide;
        if (!g) return null;
        return {
            fx: g.fromTx, fy: g.fromTy,
            toTx: g.toTx, toTy: g.toTy,
            startTs: g.startTs,
            durationMs: Math.round(g.duration * 1000),
            linear: true
        };
    }

    cancelGlide() {
        this.glide = null;
    }

    // ---------- Host simulation ----------
    update(dt, roomObj) {
        if (this.aiState === 'dead' || !this.active) return;
        this.tickTimers(dt);
        this.fireTimer = Math.max(0, this.fireTimer - dt);
        this.attackWindup = Math.max(0, this.attackWindup - dt);
        this.reconcileParticipants();      // grace-based; tab-minimize must not shrink capacity
        this.syncTrackingCapacity();       // confirmed leaver drops capacity → FIFO trim
        this.advanceGlide(dt);

        if (this.aiState === 'awake') {
            const target = this.findPursuitTarget(roomObj);
            if (target) {
                // Face the target continuously for visually coherent fan fire
                this.facing = Math.atan2(target.y - this.y, target.x - this.x);
                if (this.hasClearShot(roomObj, target)) {
                    if (this.fireTimer <= 0 && this.attackWindup <= 0) {
                        this.fireLaserFan(roomObj, target);
                        this.fireTimer = BLUE_KNIGHT.LASER_COOLDOWN_SEC;
                    } else if (this.fireTimer <= 0) {
                        // brief wind-up beat before the first fan after a fresh hit
                        this.attackWindup = BLUE_KNIGHT.LASER_WINDUP_SEC;
                    }
                }
                if (!this.glide) {
                    const goalTx = pxToTx(target.x);
                    const goalTy = pyToTy(target.y);
                    if (this.tx !== goalTx || this.ty !== goalTy) {
                        const path = findTilePath(roomObj, this.tx, this.ty, goalTx, goalTy, this, { allowDiagonal: true });
                        if (path && path.length > 0) this.startGlide(path[0].tx, path[0].ty);
                    }
                }
                return;
            }
            // attacker left the room: fall through to patrol (kept 'awake' for re-entry)
        }

        // Idle patrol: BFS toward the current figure-8 waypoint
        if (!this.glide) {
            const wpRc = flatToRC(BLUE_KNIGHT.PATROL_TILES[this.patrolIdx], TILE_COUNT);
            if (this.tx === wpRc.col && this.ty === wpRc.row) {
                this.patrolIdx = (this.patrolIdx + 1) % BLUE_KNIGHT.PATROL_TILES.length;
                return;
            }
            const path = findTilePath(roomObj, this.tx, this.ty, wpRc.col, wpRc.row, this, { allowDiagonal: true });
            if (path && path.length > 0) {
                this.startGlide(path[0].tx, path[0].ty);
            } else {
                this.patrolIdx = (this.patrolIdx + 1) % BLUE_KNIGHT.PATROL_TILES.length;
            }
        }
    }

    findPursuitTarget(roomObj) {
        let bestTarget = null;
        let bestDistSq = Infinity;

        forEachPlayerInRoom(roomObj.roomId, (p) => {
            if (!p || p.active === false) return;
            if (p.isPetrified || p.isFrozen || p.isTrapped) return;

            const isUntracked = (this.trackedUids.indexOf(p.uid) === -1);
            const isLastAttacker = (p.uid === this.lastAttackerUid);
            if (!isUntracked && !isLastAttacker) return;

            const dSq = getSquaredDistance(this.x, this.y, p.x, p.y);
            if (dSq < bestDistSq) {
                bestDistSq = dSq;
                bestTarget = p;
            }
        });

        return bestTarget;
    }




    hasClearShot(roomObj, pc) {
        // 3-ray wall check at spread offsets so the full fan passes geometry
        const base = Math.atan2(pc.y - this.y, pc.x - this.x);
        const offsets = [0, BLUE_KNIGHT.LASER_SPREAD_RAD, -BLUE_KNIGHT.LASER_SPREAD_RAD];
        for (let i = 0; i < offsets.length; i++) {
            if (!this.tileHasClearShot(roomObj, this.tx, this.ty, pc, base + offsets[i])) {
                return false;
            }
        }
        return true;
    }

    // ---------- Rendering ----------
    resolveCharacterForUid(uid) {
        if (GameState.player && GameState.player.uid === uid && GameState.player.character) {
            return GameState.player.character;
        }
        if (Array.isArray(GameState.playerArr)) {
            for (let i = 0; i < GameState.playerArr.length; i++) {
                if (GameState.playerArr[i] && GameState.playerArr[i].uid === uid && GameState.playerArr[i].character) {
                    return GameState.playerArr[i].character;
                }
            }
        }
        if (typeof LobbyState !== 'undefined' && Array.isArray(LobbyState.cachedPlayerList)) {
            for (let i = 0; i < LobbyState.cachedPlayerList.length; i++) {
                const pl = LobbyState.cachedPlayerList[i];
                if (pl && pl.uid === uid && pl.character) return pl.character;
            }
        }
        if (typeof GAME_PLAYERS_LIST !== 'undefined' && GAME_PLAYERS_LIST[uid] && GAME_PLAYERS_LIST[uid].character) {
            return GAME_PLAYERS_LIST[uid].character;
        }
        return 'Bayul';
    }


    draw() {
        if (this.aiState === 'dead' || !this.active) return;

        // Layer 1: rotating 6-sector aura disk — alternating pattern across tracked PCs
        const count = this.trackedUids.length;
        if (count > 0) {
            const SECTOR_COUNT = 6;
            const sectorArc = TAU / SECTOR_COUNT;
            const ageSec = serverNow() / 1000;
            const rotOffset = normalizeAngle(ageSec * 0.5);

            const palettes = this.trackedUids.map(uid => {
                const charName = this.resolveCharacterForUid(uid);
                return SHIELD_PALETTES[charName] || SHIELD_PALETTES.Bayul;
            });

            for (let i = 0; i < SECTOR_COUNT; i++) {
                drawAnnularShieldVisual(
                    this.x, this.y,
                    0, BLUE_KNIGHT.AURA_OUTER_R,       // innerR = 0: full disk, 40px outer
                    rotOffset + i * sectorArc,
                    rotOffset + (i + 1) * sectorArc,
                    palettes[i % count], ageSec, 1.0, false
                );
            }
        }


        // Layer 2: "BlueKnight" sprite (atlas entry already exists in graphics.js)
        const spriteInfo = GENERAL_SPRITE_ATLAS["BlueKnight"];
        if (!spriteInfo) return;
        const w = spriteInfo.dw * TILE_SIZE;
        const h = spriteInfo.dh * TILE_SIZE;
        if (npcHitFlashActive(this)) {
            const neg = getNegativeSprite('BlueKnight');
            if (neg) drawSpriteCentered(neg, null, this.x, this.y, w, h);
            else drawSpriteCentered(Assets.images.sprites, spriteInfo, this.x, this.y, w, h);
        } else {
            drawSpriteCentered(Assets.images.sprites, spriteInfo, this.x, this.y, w, h);
        }
    }
}

// ==============================================================================
// DEPLOYMENT (Phase 3 — 4 outer-edge rooms via grid midpoints, per spec)
// ==============================================================================
function getBlueKnightRoomIndices(pzlWidth, pzlHeight) {
    return {
        1: rcToFlat(0, Math.floor(pzlHeight / 2), pzlWidth),                  // West edge
        2: rcToFlat(pzlWidth - 1, Math.floor((pzlHeight - 1) / 2), pzlWidth),  // East edge
        3: rcToFlat(Math.ceil(pzlWidth / 2) - 1, 0, pzlWidth),                 // North edge
        4: rcToFlat(Math.floor(pzlWidth / 2), pzlHeight - 1, pzlWidth)         // South edge
    };
}

function deployPhase3BlueKnights(rooms, pzlWidth, pzlHeight) {
    const roomIndices = getBlueKnightRoomIndices(pzlWidth, pzlHeight);
    for (let slotId = 1; slotId <= 4; slotId++) {
        const roomObj = rooms[roomIndices[slotId]];
        if (!roomObj || isTerminalRoom(roomObj.roomId)) continue;
        if (!roomObj.NPCs) roomObj.NPCs = [];
        if (roomObj.NPCs.some(n => n && n.npcType === 'blueKnight')) continue;  // no double-spawn
        roomObj.NPCs.push(new BlueKnight(roomObj, slotId));
        console.log(`[NpcSpawn:blueKnight] BlueKnight #${slotId} placed in ${roomObj.roomId} (roomIdx ${roomObj.index})`);
    }
}