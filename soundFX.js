//soundFX.js
"use strict";

/**
 * soundFX.js - Global Top-Level Procedural Audio Management
 * Provides instant track cloning to enable multi-channel overlapping sound playback.
 */

/**
 * Instantly triggers an audio asset playback cue from the preloaded asset registry.
 * Employs memory node cloning so that the same track can overlap simultaneously without clipping.
 * @param {string} soundKey - The dictionary index identifier matching Assets.sounds ('laser', 'doorSlam', etc.)
 * @param {number} volume - Linear volume modification variable scaling from 0.0 to 1.0
 */
const SOUND_VOLUMES = {
    laser:       0.4,
    laserHvy:    0.55,
    dfltDeath:   0.85,
    doorSlam:    0.4,
    bubblePop:   0.5,
    unlock:      0.4,
    crimicAwake: 0.45,
    woodBreak:   0.6,
    stoneSlide:  0.6,
    stoneBreak:  0.6,
    slimeDeath:  0.6,
    slimeStep:   0.025,
    menuSelect1: 0.3,
    menuSelect2: 0.35,
    foodEat:     0.075,
    shield:      0.075,
    booAppear:   0.5,
    swoosh:      0.55,
    bbegDeath:   0.7,
    bbegAbsorb:  0.45
};

function triggerAudioFx(soundKey, volume = null, roomId = null) {
    // ROOM RULE: a sound tagged with a room is only audible to a player
    // standing in that room. Untagged sounds (UI / pause) stay global.
    if (roomId !== null &&
        typeof GameState !== 'undefined' && GameState.player &&
        GameState.player.roomId !== roomId) {
        return;
    }

    // The host's headless NPC driver (net03) simulates rooms nobody here is in.
    // Never emit audio from that tick.
    if (typeof isHeadlessSimTick !== 'undefined' && isHeadlessSimTick) {
        return;
    }

    // 1. Ensure the master asset cache exists and holds our requested key

    if (typeof Assets === 'undefined' || !Assets.sounds || !Assets.sounds[soundKey]) {
        console.warn(`[AudioEngine] Sound cue handle "${soundKey}" was not located inside preloaded asset arrays.`);
        return;
    }

    const resolvedVolume = (typeof volume === 'number')
        ? volume
        : ((SOUND_VOLUMES[soundKey] !== undefined) ? SOUND_VOLUMES[soundKey] : 0.4);

    try {
        // 2. Clone the underlying HTML5 Audio Node to allow safe concurrent playback instances
        let cleanAudioClone = Assets.sounds[soundKey].cloneNode(true);
        
        // Apply target volume limit parameters
        cleanAudioClone.volume = resolvedVolume;

        // 3. Fire the playback operation pass
        // .play() returns a Promise; catching handles browser policies if a player hasn't interacted yet
        cleanAudioClone.play().catch(function() {
            // Suppress console warnings if browser autoplay restriction blocks early load execution frames
        });
    } catch (audioError) {
        console.error(`[AudioEngine] Unexpected glitch playing sound file resource:`, audioError);
    }
}

function playProjectileFireSound(variantKey, volumeOverride = null, roomId = null) {
    const isCharged = (variantKey === 'charged' || variantKey === 'starTrail');
    triggerAudioFx(isCharged ? 'laserHvy' : 'laser', volumeOverride, roomId);
}

// NPC fire cues are authored host-side (fire*() early-returns for guests), so
// non-authority clients reconstruct the audio from the projectile spawn event.
// Deduplicated per (ownerUid, variant) within 100ms so multi-projectile volleys
// (e.g., Blue Knight 12-arrow nova or 3-laser fan) play once instead of stacking.
const _npcShotCueCache = {};

function playNpcProjectileFireSound(variantKey, roomId = null, ownerUid = null) {
    if (ownerUid) {
        const key = `${ownerUid}_${variantKey}`;
        const now = performance.now();
        if (_npcShotCueCache[key] && (now - _npcShotCueCache[key]) < 100) return;
        _npcShotCueCache[key] = now;
    }

    if (variantKey === 'arrow') {
        triggerAudioFx('swoosh', 0.55, roomId);        // Blue Knight arrow nova
    } else if (variantKey === 'laserBlind') {
        triggerAudioFx('laser', 0.45, roomId);         // Blue Knight laser fan
    } else if (variantKey === 'charged' || variantKey === 'starTrail') {
        triggerAudioFx('laserHvy', null, roomId);      // Doppelganger/Boollusion charged
    } else if (variantKey === 'standard') {
        triggerAudioFx('laser', null, roomId);         // Doppelganger/Boollusion burst
    } else if (variantKey === 'voidBBEG' || (typeof variantKey === 'string' && variantKey.indexOf('voidMinion') === 0)) {
        triggerAudioFx('laser', 0.5, roomId);          // BBEG / Minion void bolts
    }
}


function playPlayerDeathSound() {
    triggerAudioFx('dfltDeath');
}



// soundFX.js — Append this helper
function playSwitchSound(interactorRoomId, isPressed) {
    if (!GameState.player) return;
    
    // Only play if player is in the same room as the switch
    if (interactorRoomId !== GameState.player.roomId) return;
    
    if (isPressed) {
        triggerAudioFx('unlock', 0.4); // Click ON (louder)
    } else {
        triggerAudioFx('unlock', 0.3); // Click OFF (quieter)
    }
}

function playShieldSound(roomId = null){
    triggerAudioFx('shield', 0.075, roomId);
}
