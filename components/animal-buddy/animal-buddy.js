Component({
    options: { styleIsolation: 'apply-shared' },
    properties: {
        type: { type: String, value: 'owl' },
        size: { type: Number, value: 96 },
        // normal 平静 / plead 水汪汪地挽留 / wave 挥手打招呼
        mood: { type: String, value: 'normal' },
    },
});
