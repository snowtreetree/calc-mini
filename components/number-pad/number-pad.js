Component({
    options: { styleIsolation: 'apply-shared' },
    properties: {
        value: { type: String, value: '' },
    },
    data: {
        rows: [
            [{ key: '7', label: '7' }, { key: '8', label: '8' }, { key: '9', label: '9' }],
            [{ key: '4', label: '4' }, { key: '5', label: '5' }, { key: '6', label: '6' }],
            [{ key: '1', label: '1' }, { key: '2', label: '2' }, { key: '3', label: '3' }],
            [{ key: 'back', label: '退格', fn: true }, { key: '0', label: '0' }, { key: 'clear', label: '清除', fn: true }],
        ],
    },
    methods: {
        onKey(event) {
            this.triggerEvent('key', { key: event.currentTarget.dataset.key });
        },
    },
});
