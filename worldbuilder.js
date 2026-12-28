//worldbuilder.js
"use strict"


// (SHD) Check for game phase transition...should this go in phaseManager.js
//(SHD) will add a phase 4 for the gallery later
function checkPhaseTransitions() {
    // Phase 1 → 2: All 4 switches activated
    if (GameState.phase === PHASE.EXPLORATION && SwitchBits.get() === 15) {
        initiatePhaseTransition(1, 2);
        return;
    }

    // Phase 2 → 3: All 4 locks/unlocks completed (glyph bits collected)
    if (GameState.phase === PHASE.STATE_PUZZLE && GlyphBits.get() === 15) {
        initiatePhaseTransition(2, 3);
        return;
    }
    //(SHD) will add a phase 4 for the gallery later
}



function testBuildWorld(){
    let pzlObj = parsePuzzleString(testPzl_1)
    let testRooms = buildroomObjects(pzlObj, 1)
}



function buildroomObjects(pzlObj, gamePhase) {
    initializeLookupTables()
    let rooms = []
    
    //const SPECIAL_NODES = new Set(['Entrance', 'Glyph', 'BBEG']);
    let pzlWidth = pzlObj.width
    let pzlHeight = pzlObj.height
    
    let {fullGraph: graph} = pzlObj
    for(let i = 0; i < graph.length; i++ ){
        
        let node = graph[i]
        let roomObj = new Room(node, gamePhase)     


        if (!isTerminalRoom(node.name)){
            const barrierOptions = ROOM_BARRIERS.slice(2);
            let rndRng = new SeededRandom(roomObj.seedVal)
            roomObj.barrier_string = rndRng.choice(barrierOptions)
        }else{

            // if(node.name === 'Glyph'){roomObj.barrier_string = GLYPH_ROOM_BARRIERS}  
            // if(node.name === 'BBEG'){roomObj.barrier_string = BBEG_ROOM_BARRIERS}  
            if (isGlyphRoom(node.name)) { roomObj.barrier_string = GLYPH_ROOM_BARRIERS; }
            if (isBBEGRoom(node.name))  { roomObj.barrier_string = BBEG_ROOM_BARRIERS; }
        }
        
        //Set the room barriers
        roomObj.setBarriers();

        //setPhaseInteractors(roomObj, gamePhase)
        setPhaseInteractors(roomObj, gamePhase, pzlWidth, pzlHeight);
        setPhaseColliders(roomObj, gamePhase)

        rooms.push(roomObj)
        
    }


    deployPermanentFountains(rooms); //(SHD) exist in both phases.

    if (gamePhase === PHASE.EXPLORATION) {
        deployPhase1Slimes(rooms);
        deployPhase1Grotesques(rooms, pzlWidth, pzlHeight);
    }

    if (gamePhase === PHASE.BOSS) {
        deployPhase3BBEG(rooms);
        deployPhase3BlueKnights(rooms, pzlWidth, pzlHeight);
        deployPhase3Slimes(rooms, pzlWidth, pzlHeight);
        deployPhase3TealGrotesques(rooms, pzlWidth, pzlHeight);
        deployPhase3FountainGhosts(rooms, pzlWidth, pzlHeight);
    }


    if (gamePhase === PHASE.STATE_PUZZLE) {
        deployPhase2Boollusions(rooms, pzlWidth, pzlHeight);
        deployPhase2Slimes(rooms, pzlWidth, pzlHeight);

        // POST-PROCESSING: Keys must hide AFTER crates exist
        // Crates created in setPhaseInteractors() above
        placeProgressionKeys(rooms, pzlWidth, pzlHeight);


        // Verification check: confirm every key is co-located with its matching lock
        if (typeof DEBUG_MODE !== 'undefined' && DEBUG_MODE) {
            for (let lid = 1; lid <= 4; lid++) {
                const lockRoom = getPhase2RoomIdx(lid, pzlWidth, pzlHeight);
                const targetRoom = rooms[lockRoom];
                if (!targetRoom) {
                    console.warn(`[DRY-CHECK] Lock ${lid} target room ${lockRoom} does not exist!`);
                    continue;
                }
                const inCrates = targetRoom.crates.filter(c => c.drop && c.drop.type === 'key' && c.drop.kid === lid).length;
                const inNpcs = (targetRoom.NPCs || []).filter(n => n.drop && n.drop.type === 'key' && n.drop.kid === lid).length;
                const total = inCrates + inNpcs;
                if (total !== 1) {
                    console.warn(`[DRY-CHECK] Key ${lid} found ${total} times (expected 1) in room ${lockRoom}`);
                }
                const carrierKind = PHASE_2_KEY_CONFIG[lid].hiddenIn;
                if ((carrierKind === 'crimic' || carrierKind === 'boollusion') && total === 1 && inNpcs !== 1) {
                    console.warn(`[DRY-CHECK] Key ${lid} (hiddenIn:'${carrierKind}') landed in a crate, not a container NPC!`);
                }

            }
        }

    }


    
    console.log(`[WORLDBUILDER] Built ${rooms.length} rooms cleanly.`);
    return rooms; 
}


function setPhaseColliders(roomObj, gamePhase){
    //static colliders
    roomObj.colliders = assembleStaticColliders(roomObj, gamePhase)
    
    //dynamic collider crates...(maybe?)
    
}

function setPhaseInteractors(roomObj, gamePhase, pzlWidth, pzlHeight){
    roomObj.interactors = assembleStaticInteractors(roomObj, gamePhase);
    
    if (gamePhase === PHASE.EXPLORATION) {
        getPhase1_SwitchInteractors(roomObj, pzlWidth, pzlHeight);
        
        getPhase1_MapButtonsAndMaps(roomObj, pzlWidth, pzlHeight);
        spawnCratesInRoom(roomObj, gamePhase);
        setPhaseNPC(roomObj, gamePhase);
    } else if (gamePhase === PHASE.STATE_PUZZLE) {

        //(SHD) locks and keys should probably go here
        getPhase2_LocksAndKeys(roomObj, pzlWidth, pzlHeight);
        
        spawnCratesInRoom(roomObj, gamePhase); // ← Just crates + food
        setPhaseNPC(roomObj, gamePhase);
         
        
    } else if (gamePhase === PHASE.BOSS) {
        getPhase3_BBEGSwitchInteractors(roomObj)
    }
}

const NPC_CLASSES = {
    crimic: Crimic,
    slime: Slime,
    grotesque: Grotesque,
    doppelganger: Doppelganger,
    boollusion: Boollusion,
    bbegMinion: BBEGMinion,
    blueKnight: BlueKnight
};





//(SHD) May come back and allow spawn in phase 2 or 3
/*
function spawnGrotesquesInRoom(roomObj, gamePhase, pzlWidth, pzlHeight) {
    if (gamePhase !== PHASE.EXPLORATION && gamePhase !== PHASE.STATE_PUZZLE) return;
    if (isTerminalRoom(roomObj.roomId)) return;
    if (!roomObj.NPCs) roomObj.NPCs = [];

    // Exception 1: GrotesqueA not permitted in rooms with Locks in PHASE.STATE_PUZZLE (2)
    let allowA = true;
    if (gamePhase === PHASE.STATE_PUZZLE) {
        for (let lid = 1; lid <= 4; lid++) {
            if (roomObj.index === getPhase2RoomIdx(lid, pzlWidth, pzlHeight)) {
                allowA = false;
                break;
            }
        }
    }

    // Exception 2: GrotesqueB not permitted in rooms with Switches in PHASE.EXPLORATION (1)
    let allowB = true;
    if (gamePhase === PHASE.EXPLORATION) {
        const switchRooms = Object.values(getSwitchRoomIndices(pzlWidth, pzlHeight));
        if (switchRooms.indexOf(roomObj.index) !== -1) allowB = false;
    }


    if (allowA) roomObj.NPCs.push(new Grotesque(roomObj, 'A'));
    if (allowB) roomObj.NPCs.push(new Grotesque(roomObj, 'B'));
}
*/
function deployPhase1Grotesques(rooms, pzlWidth, pzlHeight) {
    const eligible = rooms.filter(r => r && !isTerminalRoom(r.roomId));

    const scored = eligible.map(r => ({
        room: r,
        score: new SeededRandom(r.seedVal + 222).next()
    }));

    scored.sort((a, b) => (a.score - b.score) || (b.room.index - a.room.index));
    const targetCount = Math.round(scored.length * (2 / 3));

    for (let i = 0; i < targetCount; i++) {
        spawnGrotesquesInRoom(scored[i].room, PHASE.EXPLORATION, pzlWidth, pzlHeight);
    }
}

function spawnGrotesquesInRoom(roomObj, gamePhase, pzlWidth, pzlHeight) {

    if (gamePhase !== PHASE.EXPLORATION) return;
    if (isTerminalRoom(roomObj.roomId)) return;
    if (!roomObj.NPCs) roomObj.NPCs = [];

    // Exception: GrotesqueB not permitted in rooms with Switches in PHASE.EXPLORATION (1)
    let allowB = true;
    const switchRooms = Object.values(getSwitchRoomIndices(pzlWidth, pzlHeight));
    if (switchRooms.indexOf(roomObj.index) !== -1) allowB = false;

    roomObj.NPCs.push(new Grotesque(roomObj, 'A'));
    if (allowB) roomObj.NPCs.push(new Grotesque(roomObj, 'B'));
}


function spawnDoppelgangerInRoom(roomObj, gamePhase, pzlWidth, pzlHeight) {
    if (gamePhase !== PHASE.EXPLORATION) return;
    if (isTerminalRoom(roomObj.roomId)) return;
    if (!roomObj.NPCs) roomObj.NPCs = [];

    const switchRooms = getSwitchRoomIndices(pzlWidth, pzlHeight);
    for (let sid = 1; sid <= 4; sid++) {
        if (roomObj.index === switchRooms[sid]) {
            const spawnTile = DOPPELGANGER.SWITCH_ROOM_SPAWNS[sid];
            roomObj.NPCs.push(new Doppelganger(roomObj, spawnTile));
            console.log(`[NpcSpawn:doppelganger] Dormant Doppelganger placed in ${roomObj.roomId} (Switch ${sid}) at tile ${spawnTile}`);
            return;
        }
    }
}

function spawnBoollusionInRoom(roomObj, gamePhase, pzlWidth, pzlHeight) {
    if (gamePhase !== PHASE.STATE_PUZZLE) return;
    if (isTerminalRoom(roomObj.roomId)) return;
    if (!roomObj.NPCs) roomObj.NPCs = [];

    for (let lid = 1; lid <= 4; lid++) {
        if (roomObj.index === getPhase2RoomIdx(lid, pzlWidth, pzlHeight)) {
            const spawnTile = BOOLLUSION.LOCK_ROOM_SPAWNS[lid];
            roomObj.NPCs.push(new Boollusion(roomObj, spawnTile));
            console.log(`[NpcSpawn:boollusion] Dormant Boollusion placed in ${roomObj.roomId} (Lock ${lid}) at tile ${spawnTile}`);
            return;
        }
    }
}

const NPC_SPAWNERS = [
    function(roomObj, gamePhase, pzlWidth, pzlHeight) {
        if (gamePhase === PHASE.STATE_PUZZLE) {
            spawnCrimicsInRoom(roomObj, gamePhase, pzlWidth, pzlHeight);
        }
    },
    function(roomObj, gamePhase, pzlWidth, pzlHeight) {
        spawnDoppelgangerInRoom(roomObj, gamePhase, pzlWidth, pzlHeight);
    },
    function(roomObj, gamePhase, pzlWidth, pzlHeight) {
        spawnBoollusionInRoom(roomObj, gamePhase, pzlWidth, pzlHeight);
    }
];






function setPhaseNPC(roomObj, gamePhase) {
    const pzl = GameState.currentParsedPuzzle;
    const w = pzl ? pzl.width : 0;
    const h = pzl ? pzl.height : 0;
    for (let i = 0; i < NPC_SPAWNERS.length; i++) {
        NPC_SPAWNERS[i](roomObj, gamePhase, w, h);
    }
}






function getPhase1_SwitchInteractors(roomObj, mxCols, mxRows) {
    const switchRoomIndices = getSwitchRoomIndices(mxCols, mxRows);

    let assignedSid = null;
    for (let sid = 1; sid <= 4; sid++) {
        if (roomObj.index === switchRoomIndices[sid]) {
            assignedSid = sid;
            break;
        }
    }

    if (assignedSid !== null) {
        let swt = new SwitchInteractor(roomObj.index, assignedSid);
        swt.shape = 'rect';
        swt.rect = createRect(swt.x, swt.y, swt.w, swt.h);
        swt.isPressed = isSwitchOn(assignedSid);
        roomObj.interactors.push(swt);
    }
}




// ==============================================================================
// PHASE 1 - MAP BUTTONS AND MAPS SPAWNING
// ==============================================================================

//(SHD) - Consider update to only generate the number of Map/Button = to number of players
function getPhase1_MapButtonsAndMaps(roomObj, pzlWidth, pzlHeight) {
    for (let mapId = 1; mapId <= 4; mapId++) {
        if (roomObj.index !== getMapSystemRoomIdx(mapId, pzlWidth, pzlHeight)) continue;

        const config = PHASE_1_MAP_BUTTON_CONFIG[mapId];

        // Spawn BUTTON interactor
        const button = new ButtonInteractor(roomObj.index, mapId, config);
        roomObj.interactors.push(button);

        // Spawn MAP pickup (at grate location, same room)
        const map = new MapPickup(roomObj.index, mapId, config);
        roomObj.pickups.push(map);
        // Suppress decorative grate so it doesn't double up with the functional map grate
        roomObj.hasDecorativeGrate = false;
    }
}




function getPhase2_LocksAndKeys(roomObj, pzlWidth, pzlHeight) {
    for (let lid = 1; lid <= 4; lid++) {
        if (roomObj.index !== getPhase2RoomIdx(lid, pzlWidth, pzlHeight)) continue;

        const lockConfig = PHASE_2_LOCK_CONFIG[lid];
        const lock = new LockInteractor(roomObj.index, lid, lockConfig);
        lock.shape = 'rect';
        roomObj.interactors.push(lock);
        console.log(`[LockSpawn] ${lockConfig.name.toUpperCase()} placed in room ${roomObj.index}`);
    }
}


function getPhase3_BBEGSwitchInteractors(roomObj){

    if (roomObj.roomId === 'BBEG') {
        for (let sid = 1; sid <= 4; sid++) {
            const config = PHASE_3_BBEG_SWITCH_CONFIG[sid];
            const bbegSwitch = new BBEGSwitchInteractor(roomObj.index, sid, config);
            roomObj.interactors.push(bbegSwitch);
        }
        console.log(`🔒 [WORLDBUILDER] Initialized 4 BBEG Switch interactors in Boss Arena`);
    }

}


function deployPermanentFountains(roomObjArr) {
    if (!GameState.currentParsedPuzzle) return;

    let mxCols = GameState.currentParsedPuzzle.width;
    let mxRows = GameState.currentParsedPuzzle.height;

    // Calculate the exact flat indices for the targeted corner rooms
    let northEastIndex = rcToFlat(mxCols - 1, 0, mxCols); // Top-Right Room (NE)
    let southWestIndex = rcToFlat(0, mxRows - 1, mxCols); // Bottom-Left Room (SW)

    const targets = [
        { index: northEastIndex, fid: 1 },
        { index: southWestIndex, fid: 2 }
    ];


    targets.forEach(target => {
        let room = roomObjArr[target.index];
        if (!room) return;

        // 1. Instantiate the Interactor cleanly
        let fountain = new Interactor(target.index, "66", target.fid, "fountain");
        
        // 2. ✨ FORCE SYNCHRONIZED ARCHITECTURE VALUES CORRECTLY ✨
        fountain.type = "fountain";
        fountain.tx = 6;
        fountain.ty = 6;
        fountain.tw = 2;
        fountain.th = 2;

        // Re-align the bounding box frame metrics to wrap your center 2x2 grid footprint
        fountain.rect = createRect(txToPx(6), tyToPx(6), TILE_SIZE * 2, TILE_SIZE * 2);

        // Define your permanent dual-radius properties
        fountain.colliderRadius = 0.875 * TILE_SIZE;   // Solid Wall: 56px radius
        //fountain.interactorRadius = 1.0 * TILE_SIZE;  // Healing Zone: 64px radius
        fountain.interactorRadius = 1.25 * TILE_SIZE//(SHD) original value was to small and could be missed by players

        // Set pixel anchors directly on your central sub-tile intersection line
        //fountain.centerX = txToPx(6) + TILE_SIZE;
        //fountain.centerY = tyToPx(6) + TILE_SIZE;
        fountain.cx = txToPx(6) + TILE_SIZE;
        fountain.cy = tyToPx(6) + TILE_SIZE;
        
        room.interactors.push(fountain);
        console.log(`[Spawn] Fountain FID ${target.fid} safely bundled and placed in room index ${target.index}`);
    });
}



/**
 * Spawns 8-10 crates per room filled with random food items
 * Only runs in Phase 2 (STATE_PUZZLE)
 */

function spawnCratesInRoom(roomObj, gamePhase) {
    const cfg = CRATE_PHASE_CONFIG[gamePhase];
    if (!cfg) return;
    
    if (isTerminalRoom(roomObj.roomId)) return;
    
    const prng = new SeededRandom(roomObj.seedVal + (cfg.seedOffset || 0));
    const pool = cfg.pool || CRATE_SPAWN_POOL;

    let trapTile = null;
    if (cfg.allowTraps) {
        // One trap per room, deterministically placed on a pool tile.
        const trapPicker = new SeededRandom(roomObj.seedVal + 777);
        trapTile = trapPicker.choice(pool);
        const trapVariant = (trapPicker.next() < 0.5) ? 'bubble' : 'trap';
        const trapHex = trapTile.toString(16).toUpperCase().padStart(2, '0');
        roomObj.traps = [new Trap(roomObj.index, trapHex, gamePhase, trapVariant)];
    } else {
        roomObj.traps = [];
    }

    const availablePool = (trapTile !== null) ? pool.filter(t => t !== trapTile) : pool;
    const shuffledPool = prng.shuffle(availablePool);
    const rawCount = Array.isArray(cfg.counts)
        ? prng.choice(cfg.counts)
        : (cfg.minCount + Math.floor(prng.next() * (cfg.maxCount - cfg.minCount + 1)));
    const crateCount = Math.min(rawCount, shuffledPool.length);
    const selectedTiles = shuffledPool.slice(0, crateCount);

    roomObj.crates.length = 0;

    for (let i = 0; i < selectedTiles.length; i++) {
        const tileIndex = selectedTiles[i];
        const flatHex = tileIndex.toString(16).toUpperCase().padStart(2, '0');
        
        // Weighted loot roll driven by CRATE_LOOT_TABLE
        const weightRoll = prng.next() * 100;
        let payload = null;  // 30% empty chance
        let cumulative = 0;

        for (let li = 0; li < CRATE_LOOT_TABLE.length; li++) {
            const entry = CRATE_LOOT_TABLE[li];
            cumulative += entry.weight;
            if (weightRoll < cumulative) {
                payload = new Food(roomObj.index, flatHex, entry.name, entry.label, entry.heal, entry.magic);
                break;
            }
        }
        
        const crate = new Crate(roomObj.index, flatHex, payload, gamePhase, roomObj);
        roomObj.crates.push(crate);
    }

    //(SHD) debugging information
    console.log(`[CrateSpawn] ${crateCount} crates in ${roomObj.roomId}`);
    // Optional breakdown (helps verify percentages during testing):
    const emptyCount = roomObj.crates.filter(c => !c.drop).length;
    const lootCount = roomObj.crates.filter(c => c.drop && c.drop.type === 'food').length;
    const keyCount = roomObj.crates.filter(c => c.drop && c.drop.type === 'key').length;
    
    console.log(`  → Loot: ${lootCount} | Keys: ${keyCount} | Empty: ${emptyCount}`);
}



/**
 * Places progression keys - could be in crates, NPCs, or hidden
 * Currently just puts them in crates, but ready for expansion
 */


function spawnContainerNpcFromCrates(roomObj, npcType, count, seedOffset, exclusionTiles) {
    const NpcCtor = NPC_CLASSES[npcType];
    if (!NpcCtor) {
        console.warn(`[NpcSpawn] Unregistered container NPC type: ${npcType}`);
        return;
    }
    if (!roomObj.crates || roomObj.crates.length === 0) return;

    const candidates = [];
    for (let i = 0; i < roomObj.crates.length; i++) {
        const tile = parseInt(roomObj.crates[i].flatHexToken, 16);
        if (!exclusionTiles || exclusionTiles.indexOf(tile) === -1) {
            candidates.push(i);
        }
    }

    const picker = new SeededRandom(roomObj.seedVal + seedOffset);
    const picks = [];
    let guard = 0;
    const targetCount = Math.min(count, candidates.length);
    while (picks.length < targetCount && guard < 100) {
        guard++;
        const idx = candidates[Math.floor(picker.next() * candidates.length)];
        if (picks.indexOf(idx) === -1) picks.push(idx);
    }

    picks.sort(function(a, b) { return b - a; });
    for (let k = 0; k < picks.length; k++) {
        const ci = picks[k];
        const crate = roomObj.crates[ci];
        const npc = new NpcCtor(roomObj, crate.flatHexToken, crate.drop);
        roomObj.crates.splice(ci, 1);
        roomObj.NPCs.push(npc);
        const dropDesc = crate.drop ? (crate.drop.label || crate.drop.value || crate.drop.type) : 'no drop';
        console.log(`[NpcSpawn:${npcType}] ${npc.uid} (inherits: ${dropDesc})`);
    }
}

function spawnCrimicsInRoom(roomObj, gamePhase, pzlWidth, pzlHeight) {
    if (gamePhase !== PHASE.STATE_PUZZLE) return;
    if (isTerminalRoom(roomObj.roomId)) return;

    const exclusion = getCrimicExclusionTiles(roomObj, pzlWidth, pzlHeight);
    spawnContainerNpcFromCrates(roomObj, 'crimic', CRIMIC.CRIMICS_PER_ROOM, 555, exclusion);
}


function deployPhase1Slimes(rooms) {
    const eligible = rooms.filter(r =>
        r &&
        !isTerminalRoom(r.roomId) &&
        !(r.pickups || []).some(p => p && p.type === 'map')//(SHD) may change this to allow map rooms
    );

    const scored = eligible.map(r => ({
        room: r,
        score: new SeededRandom(r.seedVal + 111).next()
    }));

    scored.sort((a, b) => (b.score - a.score) || (b.room.index - a.room.index));
    const targetCount = Math.round(scored.length * (2 / 3));

    for (let i = 0; i < targetCount; i++) {
        spawnSlimesInRoom(scored[i].room, PHASE.EXPLORATION);
    }
}

function spawnSlimesInRoom(roomObj, gamePhase) {
    if (gamePhase !== PHASE.EXPLORATION) return;
    if (isTerminalRoom(roomObj.roomId)) return;

    // Slimes never share a room with a phase-1 map pickup
    if ((roomObj.pickups || []).some(p => p && p.type === 'map')) return;
    if (!roomObj.NPCs) roomObj.NPCs = [];

    const picker = new SeededRandom(roomObj.seedVal + 111);
    const at = picker.range(0, SLIME.SPAWN_TILES.length - 1);

    const rotated = rotateArrayFrom(SLIME.SPAWN_TILES, at);
    const targetCount = SLIME.SLIMES_PER_ROOM || 1;
    let spawned = 0;
    roomObj.slimeGrate = null;

    for (let i = 0; i < rotated.length && spawned < targetCount; i++) {
        const tile = rotated[i];
        const rc = flatToRC(tile, TILE_COUNT);
        if (!isNpcTileOpen(roomObj, rc.col, rc.row, null)) continue;

        const flatHex = tile.toString(16).toUpperCase().padStart(2, '0');
        roomObj.NPCs.push(new Slime(roomObj, flatHex));
        if (!roomObj.slimeGrate && SLIME_GRATE_CONFIG[tile]) {
            roomObj.slimeGrate = SLIME_GRATE_CONFIG[tile];
        }
        spawned++;
    }


    if (spawned > 0) {
        roomObj.hasDecorativeGrate = false; // Replaced by open slime grates
        console.log(`[NpcSpawn:slime] ${roomObj.roomId} spawned ${spawned} slime(s) with open grates`);
    } else {
        console.log(`[NpcSpawn:slime] ${roomObj.roomId} — no open spawn tile, skipped`);
    }
}


function spawnPhase3SlimePair(roomObj, forcedFirstVariant = null, logTag = 'slimeP3') {
    if (!roomObj || isTerminalRoom(roomObj.roomId)) return;
    if (!roomObj.NPCs) roomObj.NPCs = [];

    const picker = new SeededRandom(roomObj.seedVal + 333);
    const at = picker.range(0, SLIME.SPAWN_TILES.length - 1);
    const rotated = rotateArrayFrom(SLIME.SPAWN_TILES, at);

    let pairVariants;
    if (forcedFirstVariant) {
        const others = ['orange', 'grey', 'magenta', 'green'].filter(v => v !== forcedFirstVariant);
        pairVariants = [forcedFirstVariant, picker.choice(others)];
    } else {
        pairVariants = picker.shuffle(['orange', 'grey', 'magenta', 'green']).slice(0, 2);
    }

    let spawned = 0;
    roomObj.slimeGrate = null;

    for (let tIdx = 0; tIdx < rotated.length && spawned < pairVariants.length; tIdx++) {
        const tile = rotated[tIdx];
        const rc = flatToRC(tile, TILE_COUNT);
        if (!isNpcTileOpen(roomObj, rc.col, rc.row, null)) continue;

        const flatHex = tile.toString(16).toUpperCase().padStart(2, '0');
        roomObj.NPCs.push(new Slime(roomObj, flatHex, pairVariants[spawned]));
        if (!roomObj.slimeGrate && SLIME_GRATE_CONFIG[tile]) {
            roomObj.slimeGrate = SLIME_GRATE_CONFIG[tile];
        }
        spawned++;
    }

    if (spawned > 0) {
        roomObj.hasDecorativeGrate = false;
        console.log(`[NpcSpawn:${logTag}] ${roomObj.roomId} spawned ${pairVariants.join(' + ')} slime`);
    }
}

function deployPhase3Slimes(rooms, pzlWidth, pzlHeight) {
    const bkIndices = Object.values(getBlueKnightRoomIndices(pzlWidth, pzlHeight));
    const fountainIndices = [
        rcToFlat(pzlWidth - 1, 0, pzlWidth),   // NE Fountain room
        rcToFlat(0, pzlHeight - 1, pzlWidth)   // SW Fountain room
    ];
    const dedicatedSet = new Set([...bkIndices, ...fountainIndices]);

    // 1. Dedicated Orange Slime pairs in the 4 Blue Knight rooms + 2 Fountain rooms
    dedicatedSet.forEach(idx => {
        spawnPhase3SlimePair(rooms[idx], 'orange', 'slimeP3Orange');
    });

    // 2. Sprinkle random equal-chance pairs across 45% of remaining interior rooms
    const eligible = rooms.filter(r =>
        r &&
        !isTerminalRoom(r.roomId) &&
        !dedicatedSet.has(r.index)
    );

    const scored = eligible.map(r => ({
        room: r,
        score: new SeededRandom(r.seedVal + 333).next()
    }));

    scored.sort((a, b) => (b.score - a.score) || (b.room.index - a.room.index));
    const targetCount = Math.round(scored.length * 0.45);

    for (let i = 0; i < targetCount; i++) {
        spawnPhase3SlimePair(scored[i].room, null, 'slimeP3');
    }
}


function deployPhase3TealGrotesques(rooms, pzlWidth, pzlHeight) {
    const bkRoomSet = new Set(Object.values(getBlueKnightRoomIndices(pzlWidth, pzlHeight)));

    // 1. All 4 Blue Knight rooms get 1 Teal Grotesque (Group A or B)
    for (let i = 0; i < rooms.length; i++) {
        const r = rooms[i];
        if (!r || isTerminalRoom(r.roomId) || !bkRoomSet.has(r.index)) continue;
        if (!r.NPCs) r.NPCs = [];
        const groupKey = (new SeededRandom(r.seedVal + 444).next() < 0.5) ? 'A' : 'B';
        r.NPCs.push(new Grotesque(r, groupKey, 'teal'));
        console.log(`[NpcSpawn:grotesqueTeal] Group ${groupKey} placed in Blue Knight room ${r.roomId}`);
    }

    // 2. 30% of remaining non-terminal rooms get 1 Teal Grotesque (Group A or B)
    const others = rooms.filter(r =>
        r &&
        !isTerminalRoom(r.roomId) &&
        !bkRoomSet.has(r.index)
    );

    const scored = others.map(r => ({
        room: r,
        score: new SeededRandom(r.seedVal + 444).next()
    }));

    scored.sort((a, b) => (a.score - b.score) || (b.room.index - a.room.index));
    const targetCount = Math.round(scored.length * 0.30);

    for (let i = 0; i < targetCount; i++) {
        const r = scored[i].room;
        if (!r.NPCs) r.NPCs = [];
        const groupKey = (new SeededRandom(r.seedVal + 445).next() < 0.5) ? 'A' : 'B';
        r.NPCs.push(new Grotesque(r, groupKey, 'teal'));
        console.log(`[NpcSpawn:grotesqueTeal] Group ${groupKey} placed in interior room ${r.roomId}`);
    }
}

function deployPhase2Boollusions(rooms, pzlWidth, pzlHeight) {
    const lockRoomSet = new Set([1, 2, 3, 4].map(lid => getPhase2RoomIdx(lid, pzlWidth, pzlHeight)));
    const candidateTiles = [30, 39, 165, 156];

    const others = rooms.filter(r => r && !isTerminalRoom(r.roomId) && !lockRoomSet.has(r.index));
    const scored = others.map(r => ({
        room: r,
        score: new SeededRandom(r.seedVal + 666).next()
    }));
    scored.sort((a, b) => (a.score - b.score) || (b.room.index - a.room.index));

    const targetCount = Math.round(scored.length * 0.25);
    for (let i = 0; i < targetCount; i++) {
        const roomObj = scored[i].room;
        if (!roomObj.NPCs) roomObj.NPCs = [];

        const rng = new SeededRandom(roomObj.seedVal + 667);
        const rotated = rotateArrayFrom(candidateTiles, rng.range(0, candidateTiles.length - 1));
        const spawnTile = rotated.find(t => {
            const rc = flatToRC(t, TILE_COUNT);
            return isNpcTileOpen(roomObj, rc.col, rc.row, null);
        }) || 30;

        roomObj.NPCs.push(new Boollusion(roomObj, spawnTile));
        console.log(`[NpcSpawn:boollusionP2] Extra Boollusion placed in ${roomObj.roomId} at tile ${spawnTile}`);
    }
}

function deployPhase2Slimes(rooms, pzlWidth, pzlHeight) {
    const lockRoomSet = new Set([1, 2, 3, 4].map(lid => getPhase2RoomIdx(lid, pzlWidth, pzlHeight)));
    const eligible = rooms.filter(r => r && !isTerminalRoom(r.roomId) && !lockRoomSet.has(r.index));

    const scored = eligible.map(r => ({
        room: r,
        score: new SeededRandom(r.seedVal + 222).next()
    }));
    scored.sort((a, b) => (b.score - a.score) || (b.room.index - a.room.index));

    const targetCount = Math.round(scored.length * 0.50);
    for (let i = 0; i < targetCount; i++) {
        const roomObj = scored[i].room;
        if (!roomObj.NPCs) roomObj.NPCs = [];

        const picker = new SeededRandom(roomObj.seedVal + 222);
        const rotated = rotateArrayFrom(SLIME.SPAWN_TILES, picker.range(0, SLIME.SPAWN_TILES.length - 1));
        const partnerVariant = (picker.next() < 0.5) ? 'green' : 'magenta';
        const pairVariants = ['blue', partnerVariant];

        let spawned = 0;
        roomObj.slimeGrate = null;
        for (let tIdx = 0; tIdx < rotated.length && spawned < pairVariants.length; tIdx++) {
            const tile = rotated[tIdx];
            const rc = flatToRC(tile, TILE_COUNT);
            if (!isNpcTileOpen(roomObj, rc.col, rc.row, null)) continue;

            const flatHex = tile.toString(16).toUpperCase().padStart(2, '0');
            roomObj.NPCs.push(new Slime(roomObj, flatHex, pairVariants[spawned]));
            if (!roomObj.slimeGrate && SLIME_GRATE_CONFIG[tile]) {
                roomObj.slimeGrate = SLIME_GRATE_CONFIG[tile];
            }
            spawned++;
        }

        if (spawned > 0) {
            roomObj.hasDecorativeGrate = false;
            console.log(`[NpcSpawn:slimeP2] ${roomObj.roomId} spawned blue + ${partnerVariant} slime`);
        }
    }
}

function deployPhase3FountainGhosts(rooms, pzlWidth, pzlHeight) {

    const fountainRoomIndices = new Array(
        rcToFlat(pzlWidth - 1, 0, pzlWidth),   // NE Fountain room
        rcToFlat(0, pzlHeight - 1, pzlWidth)   // SW Fountain room
    );
    const candidateTiles = new Array(30, 39, 165, 156);

    for (let i = 0; i < fountainRoomIndices.length; i++) {
        const roomObj = rooms[fountainRoomIndices[i]];
        if (!roomObj || isTerminalRoom(roomObj.roomId)) continue;
        if (!roomObj.NPCs) roomObj.NPCs = [];

        const spawnTile = candidateTiles.find(t => {
            const rc = flatToRC(t, TILE_COUNT);
            return isNpcTileOpen(roomObj, rc.col, rc.row, null);
        }) || 30;

        roomObj.NPCs.push(new Boollusion(roomObj, spawnTile));
        console.log(`[NpcSpawn:boollusionP3] Ghost placed in fountain room ${roomObj.roomId} at tile ${spawnTile}`);
    }
}

function getCrimicExclusionTiles(roomObj, pzlWidth, pzlHeight) {
    const excluded = [];
    const switchRoomIndices = getSwitchRoomIndices(pzlWidth, pzlHeight);

    for (let sid = 1; sid <= 4; sid++) {
        if (roomObj.index !== switchRoomIndices[sid]) continue;
        const swtRC = flatToRC(PHASE_1_SWITCH_CONFIG[sid].swt, TILE_COUNT);
        for (let i = 0; i < CRATE_SPAWN_POOL.length; i++) {
            const rc = flatToRC(CRATE_SPAWN_POOL[i], TILE_COUNT);
            const cheb = Math.max(Math.abs(rc.col - swtRC.col), Math.abs(rc.row - swtRC.row));
            if (cheb <= CRIMIC.EXCLUSION_CHEBYSHEV_TILES && excluded.indexOf(CRATE_SPAWN_POOL[i]) === -1) {
                excluded.push(CRATE_SPAWN_POOL[i]);
            }
        }
    }
    return excluded;
}


function placeProgressionKeys(roomObjArr, pzlWidth, pzlHeight) {
    for (let lid = 1; lid <= 4; lid++) {
        const keyConfig = PHASE_2_KEY_CONFIG[lid];
        const targetRoomIdx = getPhase2RoomIdx(lid, pzlWidth, pzlHeight);
        const room = roomObjArr[targetRoomIdx];
        if (!room) continue;

        let carrierPool = room.crates || [];
        let isNpcCarrier = false;

        if (keyConfig.hiddenIn === 'crimic' || keyConfig.hiddenIn === 'boollusion') {
            const matchingNpcs = (room.NPCs || []).filter(function(n) {
                return n && n.active && n.npcType === keyConfig.hiddenIn &&
                       typeof n.isContainerOpened === 'function' && !n.isContainerOpened();
            });
            if (matchingNpcs.length > 0) {
                carrierPool = matchingNpcs;
                isNpcCarrier = true;
            }
        }

        if (carrierPool.length === 0) continue;

        const pickerPrng = new SeededRandom(room.seedVal + 999);
        const target = carrierPool[Math.floor(pickerPrng.next() * carrierPool.length)];
        target.drop = new KeyInteractor(room.index, target.flatHexToken, lid, keyConfig);

        const carrierLabel = isNpcCarrier ? (target.npcType || 'NPC').toUpperCase() : 'crate';
        console.log(`[KeySpawn] Hidden Key ${keyConfig.name.toUpperCase()} baked into ${carrierLabel} ${target.uid}`);
    }
}






function applyPhaseLockdowns(rooms, gamePhase) {
    if (gamePhase >= PHASE.BOSS) {
        return;
    }

    // 🔥 FIND BBEG FROM LOCAL PARAMETER (not global!)
    let bbegRoom = null;
    for (let i = 0; i < rooms.length; i++) {
        //if (rooms[i] && rooms[i].roomId === 'BBEG') {
        if (rooms[i] && isBBEGRoom(rooms[i].roomId)) {
            bbegRoom = rooms[i];
            break;
        }
    }
    
    if (!bbegRoom) {
        console.warn("[Lockdown] BBEG room not found in world!");
        return;
    }
    
    // STEP A: Seal BBEG room itself (all gates = wall)
    bbegRoom.byteVal = 0;
    bbegRoom.gates = [0, 0, 0, 0];
    bbegRoom.colliders = assembleStaticColliders(bbegRoom, gamePhase);
    
    console.log(`🔒 [Lockdown] BBEG room sealed: byteVal=0, gates=[${bbegRoom.gates.join(', ')}]`);
    
    // STEP B: Seal gates on NEIGHBOR rooms facing BBEG
    for (let dirFromBBEG = 0; dirFromBBEG < 4; dirFromBBEG++) {
        let neighborIdx = bbegRoom.neighbors[dirFromBBEG];
        
        if (neighborIdx === null || neighborIdx >= rooms.length) continue;
        
        let neighborRoom = rooms[neighborIdx];
        let dirIntoBBEG = OPP_DIR[dirFromBBEG];
        
        if (neighborRoom.gates[dirIntoBBEG] !== 0) {
            neighborRoom.gates[dirIntoBBEG] = 0;
            
            let bitShift = dirIntoBBEG * 2;
            let mask = ~(3 << bitShift);
            neighborRoom.byteVal &= mask;
            
            neighborRoom.colliders = assembleStaticColliders(neighborRoom, gamePhase);
            
            console.log(`🔒 [Lockdown] ${neighborRoom.roomId} → BBEG gate (${dirName(dirIntoBBEG)}) sealed`);
        }
    }
}

function dirName(dir) {
    return ["N", "E", "S", "W"][dir] || "?";
}