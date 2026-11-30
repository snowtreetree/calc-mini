'use strict';

/* 二级页统一的顶部返回条
   底部标签栏只在三个 tab 页显示，二级页靠这里回去。
   做题页用 label="结束练习" 并走二次确认；其余页走 backOrHome。 */
Component({
    options: { styleIsolation: 'apply-shared' },
    properties: {
        label: { type: String, value: '返回' },
        hint: { type: String, value: '' },
    },
    methods: {
        onTap() {
            this.triggerEvent('back');
        },
    },
});
