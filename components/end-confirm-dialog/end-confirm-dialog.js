Component({
    options: { styleIsolation: 'apply-shared' },
    properties: {
        visible: { type: Boolean, value: false },
        flowerTotal: { type: Number, value: 0 },
    },
    methods: {
        onEnd() { this.triggerEvent('end'); },
        onPause() { this.triggerEvent('pause'); },
        onContinue() { this.triggerEvent('continue'); },
        noop() {},
    },
});
