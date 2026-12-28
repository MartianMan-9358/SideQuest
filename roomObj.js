//roomObj.js
"use strict"

function getPhase_ByteVal(byteVal, gamePhase, nodeIndex = -1) {
    // Exploration phase uses the deterministic zero-dead-end maze
    if (gamePhase === PHASE.EXPLORATION) {
        const pzl = GameState.currentParsedPuzzle;
        if (pzl && pzl.phase1Data && nodeIndex >= 0 && nodeIndex < pzl.phase1Data.length) {
            return pzl.phase1Data[nodeIndex];
        }
        // Fallback if called outside a parsed puzzle
        let n = (base4lookup[byteVal][DIR_N] > 0) ? base4Vals[DIR_N] * 3 : 0;
        let e = (base4lookup[byteVal][DIR_E] > 0) ? base4Vals[DIR_E] * 3 : 0;
        let s = (base4lookup[byteVal][DIR_S] > 0) ? base4Vals[DIR_S] * 3 : 0;
        let w = (base4lookup[byteVal][DIR_W] > 0) ? base4Vals[DIR_W] * 3 : 0;
        return n + e + s + w;
    }
    // Any other phase (incl. LOBBY, PUZZLE, BOSS): keep raw gate values
    return byteVal;
}


class Room{
    constructor(nodeObj, gamePhase = PHASE.LOBBY){
        this.node = nodeObj //source of information 
        this.index = nodeObj.index
        this.row  = nodeObj.row
        this.col = nodeObj.col
        this.byteVal = getPhase_ByteVal(nodeObj.byteVal, gamePhase, nodeObj.index)

        this.seedVal = nodeObj.byteVal + nodeObj.index
        this.roomId =  nodeObj.name
        this.neighbors = nodeObj.neighbors

        this.barrier_string = ""
        this.barriers = []
        this.colliders = []      // Static barriers (pattern hex, walls)
        this.projectiles = []
        this.shields = []        // player generated shields 
        this.bbegShield = null   // Phase 3 standalone boss shield (bbegShield.js)
        this.interactors = []    // Buttons, switches, grates, locks
        this.crates = []         // dynamic collider with drops
        this.traps = []          // sprung/unsprung trap objects
        this.pickups = []        // Keys, food, maps, CRATE DROPS
        this.NPCs = []           // Slimes, Grotesques, etc
        this.deathFX = []        // Active death particle bursts & fading sprites

        this.gates = [
            base4lookup[this.byteVal][DIR_N], //North
            base4lookup[this.byteVal][DIR_E], //East
            base4lookup[this.byteVal][DIR_S], //South
            base4lookup[this.byteVal][DIR_W]  //West
        ]
        
        this.hasDecorativeGrate = !isTerminalRoom(this.roomId); //(SHD) - set to 'false' when certain NPCs, Interactors, Colliders...etc. are present. May or may not be needed. 
        this.slimeGrate = null;
    }



   
    setBarriers(){
        if(this.barrier_string === ""){return}
        const tileVals = parseBarrierTiles(this.barrier_string);

        
        let colliders = [];
        for(let i = 0; i < tileVals.length; i++){
            let rc = flatToRC(tileVals[i], TILE_COUNT)
            let tx = rc.col, ty = rc.row
            
            let rect = createRect(txToPx(tx), tyToPx(ty), TILE_SIZE, TILE_SIZE)
            colliders.push({
                rect: rect,
                x: rect.x, y: rect.y, w: rect.w, h: rect.h,
                shape: 'rect',
                type: 'wall',  // Pre-set for collision.js
                static: true
            })
        }
        this.barriers = colliders
    }
}