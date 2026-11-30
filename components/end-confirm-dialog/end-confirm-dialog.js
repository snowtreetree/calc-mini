Component({
    options: { styleIsolation: 'apply-shared' },
    properties: {
        visible: { type: Boolean, value: false },
        flowerTotal: { type: Number, value: 0 },
    },
    methods: {
        onEnd() { this.triggerEvent('end'); },
        onContinue() { this.triggerEvent('continue'); },
        noop() {},
    },
});
