Component({
    options: { styleIsolation: 'apply-shared' },
    properties: {
        count: { type: Number, value: 0 },
        tappable: { type: Boolean, value: true },
    },
    methods: {
        onTap() {
            if (this.data.tappable) this.triggerEvent('flower');
        },
    },
});
