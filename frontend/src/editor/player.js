import { DEFAULT_FX } from "./store";

// Plays the source file and owns the playhead position.
export class Player {
    constructor(url, duration) {
        this.duration = duration;
        this.audio = new Audio(url);
        this.audio.preload = "auto";
        this.position = 0;
        this.direction = 0; // 1 playing, -1 rewinding, 0 stopped
        this.shuttle = 1;
        this.speed = 1;
        this.loop = false;
        this.getBounds = null; // returns {in, out} while playing a range or clip
        this.follow = true;
        this.onChange = () => {};
        this.onError = () => {};

        // Media keys and unplugged headphones change playback behind our back.
        this.audio.onpause = () => {
            if (this.direction === 1 && this.audio.paused && !this.audio.ended) this.stop();
        };
        this.audio.onplay = () => {
            if (this.direction !== 1 && !this.audio.paused) this.begin(1);
        };
        this.audio.onended = () => {
            if (this.direction !== 1) return;
            const bounds = this.getBounds?.();
            if (this.loop && bounds) this.playBounds(this.getBounds);
            else this.stop(this.duration);
        };
        this.audio.onerror = () => this.onError("The audio could not be loaded. Is the local server still running?");
    }

    get time() {
        return this.direction === 1 ? Math.min(this.duration, this.audio.currentTime * 1000) : this.position;
    }

    seek(ms) {
        this.position = Math.min(this.duration, Math.max(0, ms));
        this.audio.currentTime = this.position / 1000;
        const bounds = this.getBounds?.();
        if (bounds && (this.position < bounds.in || this.position >= bounds.out)) this.getBounds = null;
    }

    begin(direction) {
        this.direction = direction;
        this.follow = true;
        clearInterval(this.timer);
        this.lastTick = performance.now();
        this.timer = setInterval(() => this.tick(), 8);
        this.onChange();
    }

    async start() {
        this.context?.resume();
        this.audio.playbackRate = this.speed * this.shuttle;
        this.begin(1);
        try {
            await this.audio.play();
        } catch (e) {
            if (e.name === "AbortError") return; // paused again before it started
            this.stop();
            this.onError(`Playback failed: ${e.message}`);
        }
    }

    // Plays on from the playhead.
    play() {
        this.getBounds = null;
        this.shuttle = 1;
        if (this.time >= this.duration - 1) this.seek(0);
        return this.start();
    }

    // Plays a range or clip from its start. Bounds are live, so trimming while playing works.
    playBounds(getBounds) {
        const bounds = getBounds();
        if (!bounds) return this.play();
        this.getBounds = null;
        this.shuttle = 1;
        this.seek(bounds.in);
        this.getBounds = getBounds;
        return this.start();
    }

    stop(at = this.time) {
        this.direction = 0;
        this.shuttle = 1;
        this.getBounds = null;
        clearInterval(this.timer);
        this.audio.pause();
        this.seek(at);
        this.onChange();
    }

    toggle() {
        if (this.direction) this.stop();
        else this.play();
    }

    // J and L: repeated presses go 1x, 2x, 4x. Rewinding is silent.
    shuttleTo(direction) {
        const faster = this.direction === direction ? Math.min(4, this.shuttle * 2) : 1;
        if (direction === 1) {
            if (this.direction === 1) {
                this.shuttle = faster;
                this.audio.playbackRate = this.speed * faster;
                this.onChange();
            } else {
                this.stop();
                this.play();
            }
            return;
        }
        if (this.direction === 1) this.stop();
        this.shuttle = faster;
        this.begin(-1);
    }

    tick() {
        const now = performance.now();
        if (this.direction === -1) {
            this.position -= (now - this.lastTick) * this.shuttle;
            if (this.position <= 0) this.stop(0);
        } else if (this.getBounds) {
            const bounds = this.getBounds();
            if (!bounds) this.getBounds = null;
            else if (this.time >= bounds.out) {
                if (this.loop) this.audio.currentTime = bounds.in / 1000;
                else this.stop(bounds.out);
            }
        }
        this.lastTick = now;
    }

    // Speed and frequency can be heard live. Reverse only applies on export.
    setFx(fx = DEFAULT_FX) {
        this.speed = fx.speed;
        this.audio.playbackRate = fx.speed * this.shuttle;
        const low = fx.lowCut > 0;
        const high = fx.highCut < DEFAULT_FX.highCut;
        if (!this.context) {
            if (!low && !high) return;
            this.context = new AudioContext();
            this.source = this.context.createMediaElementSource(this.audio);
            const filter = (type) => new BiquadFilterNode(this.context, { type, Q: -3.01 }); // same slope as ffmpeg
            this.lowNode = filter("highpass");
            this.highNode = filter("lowpass");
        }
        for (const node of [this.source, this.lowNode, this.highNode]) node.disconnect();
        let last = this.source;
        if (low) {
            this.lowNode.frequency.value = fx.lowCut;
            last = last.connect(this.lowNode);
        }
        if (high) {
            this.highNode.frequency.value = Math.min(fx.highCut, this.context.sampleRate / 2);
            last = last.connect(this.highNode);
        }
        last.connect(this.context.destination);
    }

    destroy() {
        clearInterval(this.timer);
        this.direction = 0;
        this.audio.onpause = this.audio.onplay = this.audio.onended = this.audio.onerror = null;
        this.audio.pause();
        this.audio.removeAttribute("src");
        this.audio.load();
        this.context?.close();
    }
}
