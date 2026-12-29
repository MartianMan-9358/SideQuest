"use strict";

/**
 * HTMLObjs.js - Asset Pipeline & Storage System
 * Adjusted paths from draft_08 folder to sibling Images/Sounds directories
 */
const Assets = {
    // Dictionary storage caches for quick retrieval
    images: {},
    sounds: {},

   
    imgBase: "./Images/",
    sndBase: "./Sounds/",

    // Source mapping manifests matching your folder filenames exactly
    imageSources: {
        marble: 'GreyAndBlackMarble.png',
        stone: 'LightAndDarkStone.png',
        locks: 'LocksAndKeys2ReSize.png',
        sprites: 'SpriteSheetGeneral7.png',
        gallery: 'GallerySmall.png'
    },
    soundSources: {
        laser: 'Laser Shot.mp3',
        laserHvy: 'rlaunch_short.mp3',
        dfltDeath: 'Laser Shot(mod).mp3',
        doorSlam: 'heavyDoorSlam.mp3',
        bubblePop: 'bubblepop.mp3',
        unlock: 'qubodup-DoorClose04.ogg',
        crimicAwake: 'drawer_open_short.mp3',
        woodBreak: 'woodSmash.mp3',
        stoneSlide: 'stone_door.ogg',
        stoneBreak: 'boulder_drop.ogg',
        slimeDeath: 'slime_step_1.ogg',
        slimeStep: 'slime_step_qck.ogg',
        menuSelect1: 'vgmenuhighlight.ogg',
        menuSelect2: 'vgmenuhighlight2.ogg',
        foodEat: 'nomnomnom_SHD2.mp3',
        shield: 'flaunch.mp3',
        booAppear: 'rlaunch_revrs.mp3',
        swoosh: 'swish-10_modified.mp3',
        bbegDeath: 'space_creature_death00.mp3',
        bbegAbsorb:'nomnomnom_SHD2.mp3',
        CrystalCavern: 'Crystal_Cavern.ogg'
        
    },

    // Tracking progress states
    totalAssets: 0,
    loadedCount: 0,

    /**
     * Initializes resource counters and fires parallel asset loading
     * @returns {Promise<boolean>} Resolves true when all elements are cached
     */
    loadAll() {
        const imgKeys = Object.keys(this.imageSources);
        const sndKeys = Object.keys(this.soundSources);
        
        this.totalAssets = imgKeys.length + sndKeys.length;
        this.loadedCount = 0;

        console.log(`%c[AssetManager] Initializing pipeline for ${this.totalAssets} resources...`, "color: #00ffff;");

        return new Promise((resolve, reject) => {
            
            // 1. Map and trigger Image Promises
            const imagePromises = imgKeys.map(key => {
                return new Promise((resImg, rejImg) => {
                    const img = new Image();
                    img.src = this.imgBase + this.imageSources[key];
                    
                    img.onload = () => {
                        this.images[key] = img;
                        this._updateProgress();
                        resImg();
                    };
                    
                    img.onerror = () => {
                        console.error(`[AssetManager] Failed loading image from: ${img.src}`);
                        rejImg(`Image error: ${key}`);
                    };
                });
            });

            
            // 2. Map and trigger Audio Promises
            const soundPromises = sndKeys.map(key => {
                return new Promise((resSnd, rejSnd) => {
                    const audio = new Audio();
                    audio.src = this.sndBase + this.soundSources[key];
                    
                    audio.onloadeddata = () => {
                        audio.onloadeddata = null;
                        this.sounds[key] = audio;
                        this._updateProgress();
                        resSnd();
                    };
            
                    // CHANGE THIS PART BELOW:
                    audio.onerror = () => {
                        console.warn(`[AssetManager] Sound load warning: ${key} failed (${audio.src})`);
                        resSnd();  // ✅ Changed from rejSnd() to resSnd()
                    };
                });
            });

            // 3. Coordinate all executions simultaneously in parallel
            Promise.all([...imagePromises, ...soundPromises])
                .then(() => {
                    console.log("%c[AssetManager] All assets loaded successfully into memory cache.", "color: #00ff00; font-weight: bold;");
                    resolve(true);
                })
                .catch(err => {
                    console.error("[AssetManager] Critical failure loading assets pipeline:", err);
                    reject(err);
                });
        });
    },

    /**
     * Increments the asset load counters
     * @private
     */
    _updateProgress() {
        this.loadedCount++;
        const pct = Math.floor((this.loadedCount / this.totalAssets) * 100);
        console.log(`[AssetManager] Loading: ${pct}% (${this.loadedCount}/${this.totalAssets})`);
    },

    /**
     * Instantly clones and plays a sound effect asset from cache memory
     * @param {string} key - Dictionary name assigned in soundSources
     * @param {number} volume - Linear sound value range from 0.0 to 1.0
     */
    playSound(key, volume = 0.5) {
        if (this.sounds[key]) {
            const soundInstance = new Audio(this.sounds[key].src);
            soundInstance.volume = volume;
            soundInstance.play().catch(() => {
                // Safe guard against browser interaction rules
            });
        } else {
            console.warn(`[AssetManager] Sound key "${key}" not found in cache dictionary.`);
        }
    }
};

/**
 * Loads all game assets before initialization proceeds
 * @returns {Promise<boolean>} Resolves true on success, rejects on failure
 */
async function loadAssets() {
    console.log("%c[AssetLoader] Loading game assets...", "color: #00ffff; font-weight: bold;");
    
    if (typeof Assets === 'undefined' || !Assets.loadAll) {
        console.error("[AssetLoader] Asset manager not found!");
        throw new Error("Assets object not initialized");
    }
    
    try {
        await Assets.loadAll();
        console.log("%c[AssetLoader] All assets loaded successfully!", "color: #00ff00;");
        return true;
    } catch (error) {
        console.error("[AssetLoader] Failed to load assets:", error);
        throw error;
    }
}