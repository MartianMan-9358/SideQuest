//itemObjs.js
"use strict";

/**
 * itemObjs.js - Master Flat-Index Blueprints for Play Area Grid Elements
 * Mapped strictly to the uniform 14x14 flat integer indexing architecture.
 */
class GridObject {
    constructor(roomIdx, flatHexToken, type, hasCollision = false, phase = 1) {
        this.roomIdx = roomIdx;
        this.flatHexToken = flatHexToken;
        this.type = type;
        this.hasCollision = hasCollision;
        this.phase = phase;
        
        this.flatIndex = parseInt(flatHexToken, 16);
        const rc = flatToRC(this.flatIndex, TILE_COUNT);
        this.tx = rc.col;
        this.ty = rc.row;
        
        // Base Box
        this.w = TILE_SIZE;
        this.h = TILE_SIZE;
        this.x = txToPx(this.tx);
        this.y = tyToPx(this.ty);
        
        //Center Derived from Box Matrix
        const center = deriveCenterFromBox(this.x, this.y, this.w, this.h);
        this.cx = center.cx;
        this.cy = center.cy;
    }
}

// --- Pickups ---
class Pickup extends GridObject {
    constructor(roomIdx, flatHexToken, type, value, phase = 1) {
        super(roomIdx, flatHexToken, type, false, phase);
        this.value = value;
        this.radius = 15;
        
        // ✅ Add circle collision for pickup check
        this.circle = createCircle(this.cx, this.cy, this.radius);
    }
}

// --- Interactors ---
class Interactor extends GridObject {
    constructor(roomIdx, flatHexToken, id, actionType, phase = 1) {
        super(roomIdx, flatHexToken, 'interactor', true, phase);
        this.id = id;
        this.actionType = actionType;
        this.state = false;
       
        this.rect = createRect(txToPx(this.tx), tyToPx(this.ty), TILE_SIZE, TILE_SIZE);
    }
}

// --- Crates ---
class Crate extends GridObject {
    constructor(roomIdx, flatHexToken, dropObject, phase = 2, roomObj = null) {
        super(roomIdx, flatHexToken, 'crate', true, phase);
        this.isBroken = false;
        
        // ✅ dropObject can be Food, Key, or any Pickup subclass
        this.drop = dropObject; //(SHD) can be null

        this.uid = makeItemUid(roomIdx, 'crate', flatHexToken);
        
        this.rect = createRect(this.x, this.y, this.w, this.h);
    }
}

// --- Traps (Phase 2, disguised as crates) ---
class Trap extends GridObject {
    constructor(roomIdx, flatHexToken, phase = 2, trapVariant = 'trap') {
        super(roomIdx, flatHexToken, 'trap', true, phase);
        this.trapVariant = trapVariant;
        this.isSprung = false;
        this.uid = makeItemUid(roomIdx, 'trap', flatHexToken);
        this.rect = createRect(this.x, this.y, this.w, this.h);
    }
}



const PROJECTILE_BOUNDS = {
    x: OFFSET_PLAY_X + (0.5 * TILE_SIZE),   // 352 + 32 = 384
    y: OFFSET_PLAY_Y + (0.5 * TILE_SIZE),   // 2 + 32 = 34
    w: 13 * TILE_SIZE,                      // 832px
    h: 13 * TILE_SIZE                       // 832px
};


class Projectile {
    constructor(roomIdx, originX, originY, vx, vy, ownerID, ownerType = "PC", variant = null, variantKey = 'standard') {
        this.variantKey = PROJECTILE_VARIANTS[variantKey] ? variantKey : 'standard';
        const v = variant || PROJECTILE_VARIANTS[this.variantKey];

        this.roomIdx = roomIdx;
 
        this.type = 'projectile';
        this.variant = v;
        this.damage = v.damage;
        this.speed = v.speed;
        
        this.x = originX;
        this.y = originY;
        this.prevX = originX;
        this.prevY = originY;
        this.ownerID = ownerID;
        this.ownerType = ownerType;

        this.state = 3
        
        this.vx = vx;
        this.vy = vy;
        
        this.radius = v.radius;
        this.active = true;
        
        this.lifetime = 0;
        this.maxLifetime = v.maxLifetime;
        
        this.trail = [];
    }
    
    update(dt) {
        if (!this.active) return;
        
        this.prevX = this.x;
        this.prevY = this.y;

        this.x += this.vx * dt;
        this.y += this.vy * dt;
        
        const styleId = this.variant && this.variant.projectileStyle;
        const style = PROJECTILE_STYLES[styleId];
        if (!style || style.trail !== 'none') {
            this.trail.push({ x: this.x, y: this.y });
            if (this.trail.length > 14) this.trail.shift();
        }

        
        this.lifetime += dt;
        if (this.lifetime >= this.maxLifetime) {
            this.active = false;
            return;
        }
        
        // Out-of-bounds check
        if (this.x < PROJECTILE_BOUNDS.x || 
            this.x > PROJECTILE_BOUNDS.x + PROJECTILE_BOUNDS.w ||
            this.y < PROJECTILE_BOUNDS.y || 
            this.y > PROJECTILE_BOUNDS.y + PROJECTILE_BOUNDS.h) {
            this.active = false;
        }
    }
}



// --- Switches ---
class SwitchInteractor extends Interactor {
    constructor(roomIdx, sid) {
        super(roomIdx, "00", sid, 'switch', 1);
        this.type = 'switch';
        this.sid = sid;
        this.bitValue = Math.pow(2, this.sid - 1);
        this.isPressed = isSwitchOn(this.sid);

        let localTx = 0, localTy = 0;
        if (sid === 1) { localTx = 11.375; localTy = 1.0;   } 
        if (sid === 2) { localTx = 12.75;  localTy = 11.375; } 
        if (sid === 3) { localTx = 2.375;  localTy = 12.75;  } 
        if (sid === 4) { localTx = 1.0;    localTy = 2.375;  } 

        // Sizing presets
        let width = 0.25 * TILE_SIZE; 
        let height = 0.25 * TILE_SIZE;
        
        // Establish the visual center axis targets first
        this.cx = txToPx(localTx) + (width / 2);
        this.cy = tyToPx(localTy) + (height / 2);

        // 🌟 Bounding Box Derived from Center Matrix
        const box = deriveBoxFromCenter(this.cx, this.cy, width, height);
        this.x = box.x;
        this.y = box.y;
        this.w = box.w;
        this.h = box.h;

        this.rect = createRect(this.x, this.y, this.w, this.h);
    }
   
   
    checkPlayer(player) {
        if (!isLocalPlayer(player)) return;
        
        // Always ensure the occupancy array exists
        if (player === GameState.player && !player.onSwitches) {
            player.onSwitches = [false, false, false, false];
        }
    
        const pCirc = playerCircle(player);
        const steppingOn = !player.isIncapacitated() && circleRectOverlap(pCirc, this.rect);
        
        // ONLY update my own occupancy record; don't touch this.isPressed
        if (player === GameState.player) {
            if (steppingOn !== player.onSwitches[this.sid - 1]) {
                player.onSwitches[this.sid - 1] = steppingOn;
            }
        }
        // Note: this.isPressed is NEVER modified here anymore
    }


   


    
}



// itemObjs.js - FIXED VERSION

// ==============================================================================
// KEY INTERACTOR (Pickup Item - Phase 2)
// ==============================================================================
class KeyInteractor extends Pickup {
    constructor(roomIdx, flatHexToken, kid, config) {
        super(roomIdx, flatHexToken, 'key', config.name, 2);
        this.type = 'key';

        this.uid = makeItemUid(roomIdx, 'key', `${config.name}_${flatHexToken}`);
        this.remoteTaken = false;
        
        this.kid = kid;
        this.config = config;
        this.state = config.state; // Opposite of matching lock
        this.active = false;

        this.radius = 12; // Smaller than player radius (24) for clean pickup
        this.circle = createCircle(this.cx, this.cy, this.radius);
    }

    checkPlayer(player) {
        // Player must match key's state to see/pick up
        if (player.state !== this.state) return;

        // Player can only hold one key
        if (player.heldKey !== null && player.heldKey !== undefined) return;

        // Guard + pickup distance check
        if (!isLocalPlayerNearPickup(player, this)) return;

        const self = this;
        
        if (typeof attemptItemPickup === 'function') {
            attemptItemPickup(
                getCurrentRoom(), 
                this, 
                player, 
                function() { // applyEffects
                    self.active = false;
                    // Saves inventory as a dictionary object form to feed HUD and verify locks
                    player.heldKey = { lid: self.kid, name: self.value, uid: self.uid, originRoomId: getRoomNameByIndex(self.roomIdx)}; 
                    triggerAudioFx('unlock', 0.4);
                }, 
                { keyId: this.kid, state: 'held' }, // claimExtras
                function(itemRef) { // onCommitted
                    // 🔒 Winner Arms Trigger: Attach automated cloud drop trigger right on this item reference
                    itemRef.onDisconnect().remove();
                    console.log(`[NET-TX] Key ${self.value.toUpperCase()} secured. Disconnect hook armed.`);
                }
            );
        }
    }

}


// ==============================================================================
// LOCK INTERACTOR (Phase 2) - FIXED KEY POSSESSION CHECK
// ==============================================================================

class LockInteractor extends Interactor {
    constructor(roomIdx, lid, config) {
        // "00" dummy flat hex token used for custom sub-grid interactors
        super(roomIdx, "00", lid, 'lock', 2);
        this.type = 'lock';
        this.lid = lid;
        this.config = config;
        this.requiredState = config.requiredState;
        this.bitValue = config.bitValue;
        this.ang = config.ang;

        // 📐 Lock Trigger (LKT) Footprint Sizing & Wall Alignment
        const triggerW = 0.35 * TILE_SIZE;
        const triggerH = 0.35 * TILE_SIZE;
        const dir = Math.round(this.ang / PIhalf) % 4;
        const mounted = mountAgainstWall(tileGridToPx(config.lkt_tx, config.lkt_ty), dir, triggerW, triggerH);
        this.cx = mounted.cx;
        this.cy = mounted.cy;
        this.x = mounted.x;
        this.y = mounted.y;
        this.w = mounted.w;
        this.h = mounted.h;

        // Cache coordinates into a standard bounding payload box
        this.rect = createRect(this.x, this.y, this.w, this.h);
        
        // Render asset grid cache lines used by drawPhase2Locks()
        this.spriteTx = config.lks_tx;
        this.spriteTy = config.lks_ty;
    }


    checkPlayer(player) {
        if (!isLocalPlayer(player)) return; 
        if (isGlyphOn(this.lid)) return;
    
        if (player.state !== this.requiredState) return;
        
        // Match checking rules safely evaluate nested object form properties
        if (!player.heldKey || player.heldKey.lid !== this.lid) return;
    
        const pCirc = playerCircle(player);
        if (circleRectOverlap(pCirc, this.rect)) {
            const roomObj = getCurrentRoom();
            
            // Extract saved key uid from inventory object model path to cancel cloud triggers authoritatively
            if (typeof consumeKeyAtLock === 'function') {
                consumeKeyAtLock(roomObj, player.heldKey.uid);
            }
            
            player.heldKey = null; // Free up local inventory slot instantly

            setGlyphBit(this.lid); 
            triggerAudioFx('unlock', 0.6);
        }
    }

}




class Food extends Pickup {
    constructor(roomIdx, flatHexToken, name, label, healAmount = 20, magicAmount = 30) {
        super(roomIdx, flatHexToken, 'food', name, 2);
        this.label = label;

        this.uid = makeItemUid(roomIdx, label, flatHexToken);
        this.healAmount = healAmount; 
        this.magicAmount = magicAmount;
        this.remoteTaken = false; // ✅ Added tracking flag to lock asynchronous rollbacks
    }

    checkPlayer(player) {
        if (!isLocalPlayerNearPickup(player, this)) return;
    
        // Dumb delegation pass directly to network layers
        if (typeof attemptItemPickup === 'function') {
            attemptItemPickup(getCurrentRoom(), this, player);
        }
    }

}




// ==============================================================================
// BUTTON INTERACTOR (Phase 1 - Map/Button System)
// ==============================================================================

class ButtonInteractor extends Interactor {
    constructor(roomIdx, mapId, config) {
        // "00" dummy flat hex token for custom placement
        super(roomIdx, "00", mapId, 'button', 1);
        
        this.type = 'button';
        this.mapId = mapId;
        this.config = config;
        
        // Button dimensions
        const buttonRadius = 0.375 * TILE_SIZE;
        const buttonDiameter = buttonRadius * 2;
        
        // ✅ Calculate center pixel position (tile → pixel conversion)
        const centerX = txToPx(config.btn_tx) + TILE_SIZE / 2;
        const centerY = tyToPx(config.btn_ty) + TILE_SIZE / 2;
        
        // Store center for reference/debugging
        this.cx = centerX;
        this.cy = centerY;
        this.radius = buttonRadius;
        
        // ✅ Use YOUR deriveBoxFromCenter utility (from utils_Gen.js)
        const bounds = deriveBoxFromCenter(centerX, centerY, buttonDiameter, buttonDiameter);
        
        // Bounding box for collision system
        this.x = bounds.x;
        this.y = bounds.y;
        this.w = bounds.w;
        this.h = bounds.h;
        
        // ✅ createRect expects x, y, w, h - returns rectangular collision payload
        this.rect = createRect(this.x, this.y, this.w, this.h);
        this.isPressed = false;
        this.forceEnabled = false;
        this.holdUntil = 0;
    }

    checkPlayer(player) {
        if (!isLocalPlayer(player)) return;
        if (this.forceEnabled) return;

        const pCirc = playerCircle(player);
        const touching = !player.isIncapacitated() && circleRectOverlap(pCirc, this.rect);
        const now = serverNow();

        if (touching) {
            this.isPressed = true;
            const playerCount = (typeof getSessionPlayerCount === 'function') ? getSessionPlayerCount() : 1;
            const holdSec = (playerCount <= 1) ? 3.0 : 0;
            this.holdUntil = now + (holdSec * 1000);
        } else {
            this.isPressed = (now < this.holdUntil);
        }
    }

    update(dtSeconds) {
        if (this.forceEnabled) return;
        if (this.isPressed && serverNow() >= this.holdUntil) {
            this.isPressed = false;
        }
    }
}

// ==============================================================================
// BBEG BOSS ROOM SWITCH INTERACTOR
// ==============================================================================
class BBEGSwitchInteractor extends Interactor {
    constructor(roomIdx, sid, config) {
        super(roomIdx, "00", sid, 'bbeg_switch', 3);
        this.type = 'bbeg_switch';
        this.sid = sid;
        this.config = config;
        
        // 📐 Bounding Box Geometry: size (0.25 x 0.25 TILE_SIZE) = 16px by 16px
        const size = 0.25 * TILE_SIZE;
        const rc = flatToRC(config.swt, TILE_COUNT);
        const mounted = mountAgainstWall(tileGridToPx(rc.col, rc.row), config.direction, size, size);
        this.cx = mounted.cx;
        this.cy = mounted.cy;
        this.x = mounted.x;
        this.y = mounted.y;
        this.w = mounted.w;
        this.h = mounted.h;

        this.rect = createRect(this.x, this.y, this.w, this.h);
       
        // Dynamic presence tracking flag
        this.isPressed = false;
        this.holdUntil = 0;   // wall-clock serverNow() ms timestamp when the 3.0s hold tail expires
    }

    checkPlayer(player) {
        if (!isLocalPlayer(player)) return;
        
        const pCirc = playerCircle(player);
        const touching = circleRectOverlap(pCirc, this.rect);
        const now = serverNow();
        
        // Occupancy bookkeeping ONLY — mirrors ButtonInteractor.
        // Authority comes from aggregateAndBroadcastBBEGBits() + the RTDB listener.
        if (touching && !player.isIncapacitated()) {
            // Standing on it: pressed, tail fully refreshed (refresh, don't accumulate)
            this.isPressed = true;
            const holdSec = (typeof getBBEGSwitchHoldSeconds === 'function')
                ? getBBEGSwitchHoldSeconds()
                : BBEG_SHIELD.SWITCH_HOLD_SECONDS;
            this.holdUntil = now + (holdSec * 1000);
        } else {
            // Off it (or incapacitated): ride out the remaining wall-clock tail
            this.isPressed = (now < this.holdUntil);
        }

    }
    update(dtSeconds) {
        if (this.isPressed && serverNow() >= this.holdUntil) {
            this.isPressed = false;
        }
    }

}

// ==============================================================================
// MAP PICKUP (Phase 1 - Map/Button System)
// ==============================================================================

class MapPickup extends Pickup {
    constructor(roomIdx, mapId, config) {
        // "00" dummy flat hex token for custom placement
        super(roomIdx, "00", 'map', 'map_item', 1);
        
        this.type = 'map';
        this.mapId = mapId;
        this.config = config;
        this.associatedButtonMapId = mapId; // Links to button of same ID
        this.active = true; // Can be collected?
        
        this.uid = makeItemUid(roomIdx, 'map', mapId);
        this.remoteTaken = false; 
        
        // Position at GRATE location (where map emerges), NOT button!
        const centerX = txToPx(config.grt_tx) + TILE_SIZE / 2;
        const centerY = tyToPx(config.grt_ty) + TILE_SIZE / 2;
        
        this.cx = centerX;
        this.cy = centerY;
        this.radius = 15; // Smaller than player radius
        
        // Circle for pickup detection
        this.circle = createCircle(this.cx, this.cy, this.radius);
    }
    
    checkPlayer(player) {
        // CONDITION 1: Associated button must be ON
        if (!isMapButtonOn(this.associatedButtonMapId)) {
            return; // Map is hidden under grate - cannot be picked up
        }
        
        // CONDITION 2: Player can't hold multiple maps
        if (player.hasMap) {
            return; // Already has a map
        }
        
        // Guard + pickup distance check
        if (!isLocalPlayerNearPickup(player, this)) return;

        const self = this;
        
        // 📡 DELEGATE CLAIM TO NETWORKING TRANSACTION LAYERS WITH EXPLICIT ID EXTRA METADATA
        if (typeof attemptItemPickup === 'function') {
            attemptItemPickup(
                getCurrentRoom(), 
                this, 
                player, 
                function() { // 4. applyEffects (Local instant prediction layer)
                    self.active = false;
                    player.hasMap = true;
                    player.heldMap = self.mapId;
                    updateAutoMapVisit(GameState.currentRoomIndex, true);
                    
                    console.log(`[MAP] Player picked up Map ${self.mapId} from grate at (${self.config.grt_tx},${self.config.grt_ty})`);
                    triggerAudioFx('unlock', 0.5);
                }, 
                { mapId: this.mapId }, // 5. claimExtras
                function() { // 6. onCommitted (Fires ONLY on winning the server claim)
                    if (isNetworkReady()) {
                        firebase.database().ref(PATHS.possession(player.uid)).update({
                            hasMap: true,
                            heldMap: self.mapId
                        });
                        console.log(`[NET-TX] Map possession persisted for ${player.uid}`);
                    }
                }
            ); 
        }
    }

    
}

// ==============================================================================
// MAGIC WAND PICKUP (Phase 3 - Blue Knight Drop Item)
// ==============================================================================
class WandPickup extends Pickup {
    constructor(roomIdx, flatHexToken, slotId) {
        super(roomIdx, flatHexToken, 'wand', 'MagicWand', 3);
        this.type = 'wand';
        this.slotId = slotId;
        this.uid = makeItemUid(roomIdx, 'wand', 'BK' + slotId);
        this.active = false;
        this.remoteTaken = false;
        this.radius = 15;
        this.circle = createCircle(this.cx, this.cy, this.radius);
    }

    checkPlayer(player) {
        if (player.hasWand) return;
        if (!isLocalPlayerNearPickup(player, this)) return;

        const self = this;

        if (typeof attemptItemPickup === 'function') {
            attemptItemPickup(
                getCurrentRoom(),
                this,
                player,
                function() { // applyEffects
                    self.active = false;
                    player.hasWand = true;
                    triggerAudioFx('unlock', 0.5);
                    console.log(`[WAND] Player picked up Magic Wand ${self.uid}`);
                },
                { wandSlot: this.slotId, state: 'claimed' },
                function() { // onCommitted
                    // ⚠️ INVARIANT: NEVER arm onDisconnect().remove() and NEVER delete this
                    // items/ node. A wand is "on the ground" iff its node is ABSENT
                    // (resyncRoomItems). Node present + dead knight → active = false, so a
                    // refresh restores hasWand via game/possession/<uid> and no second wand
                    // can spawn. A deletion here would fire child_removed → applyRemoteKeyReturn()
                    // and resurrect the wand at the dead knight = infinite wand glitch.
                    if (isNetworkReady()) {
                        firebase.database().ref(PATHS.possession(player.uid)).update({
                            hasWand: true
                        });
                    }
                    console.log(`[NET-TX] Magic Wand ${self.uid} permanently claimed for ${player.uid}.`);
                }

            );
        }
    }
}
