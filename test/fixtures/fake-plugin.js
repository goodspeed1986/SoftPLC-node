'use strict';
const options = JSON.parse(process.argv[2] || '{}');
const createApi = require(`${options.pluginapi}/index.js`);
(async () => {
    const plugin = createApi();
    const params = await plugin.params.get();
    const channels = await plugin.channels.get();
    plugin.onAct(message => plugin.sendData([{ id: '1', value: message.data[0].value }]));
    // Value 7 means the configured parameter and one channel arrived intact.
    plugin.sendData([{ id: '1', value: params.port === 1502 && channels.length === 1 ? 7 : -1, chstatus: 1 }]);
})();
setInterval(() => {}, 1000);
