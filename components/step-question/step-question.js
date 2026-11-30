Component({
    options: { styleIsolation: 'apply-shared' },
    properties: {
        question: { type: Object, value: null },
        selectedKey: { type: String, value: '' },
    },
    methods: {
        onSelect(event) {
            this.triggerEvent('select', { key: event.currentTarget.dataset.key });
        },
    },
});
