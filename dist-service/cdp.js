"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.setFileInput = setFileInput;
/** Attaches local files to an <input type=file> through CDP; page script cannot do this. */
async function setFileInput(wc, selector, files) {
    const dbg = wc.debugger;
    const attachedHere = !dbg.isAttached();
    try {
        if (attachedHere)
            dbg.attach('1.3');
        const { root } = await dbg.sendCommand('DOM.getDocument', { depth: 0 });
        const { nodeId } = await dbg.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector });
        if (!nodeId)
            return false;
        await dbg.sendCommand('DOM.setFileInputFiles', { nodeId, files });
        return true;
    }
    catch {
        return false;
    }
    finally {
        if (attachedHere && dbg.isAttached()) {
            try {
                dbg.detach();
            }
            catch {
                // Already detached by navigation
            }
        }
    }
}
