/* eslint-disable import/no-cycle */
/**
 * Function to restore copy from backup
 * @param {Scope=} scope - The circuit on which redo is called
 * @category data
 */
import { layoutModeGet } from '../layoutMode';
import Scope, { scopeList } from '../circuit';
import { loadScope } from './load';
import { updateRestrictedElementsInScope } from '../restrictedElementDiv';
import { forceResetNodesSet } from '../engine';
import { backUp, scheduleBackup } from './backupCircuit';
import { projectSavedSet } from './project';
import { restoreRAMData } from '../sequential/RAM';
/**
 * Function called to generate a prompt to save an image
 * @param {Scope=} - the circuit in which we want to call redo
 * @category data
 * @exports redo
 */
export default function redo(scope = globalScope) {
    if (layoutModeGet()) return;
    if (scope.history.length === 0) return;
    // Record edits made since the last mousedown; a new edit clears the redo history
    // instead of being overwritten by the redone state
    scheduleBackup(scope);
    if (scope.history.length === 0) return;
    const backupOx = globalScope.ox;
    const backupOy = globalScope.oy;
    const backupScale = globalScope.scale;
    globalScope.ox = 0;
    globalScope.oy = 0;
    const tempScope = new Scope(scope.name);
    loading = true;
    let restoredData;
    try {
        loadScope(tempScope, JSON.parse(scope.history[scope.history.length - 1]), true);
        restoreRAMData(scope, tempScope);
        tempScope.backups = scope.backups;
        tempScope.history = scope.history;
        tempScope.id = scope.id;
        tempScope.name = scope.name;
        tempScope.testbenchData = scope.testbenchData;
        // Keep the restored entry identical to how the loaded circuit serializes, so the next
        // backup does not mistake a different connection order for a new edit
        restoredData = JSON.stringify(backUp(tempScope));
    } catch (err) {
        // Leave the current circuit usable when the restore fails
        globalScope.ox = backupOx;
        globalScope.oy = backupOy;
        loading = false;
        throw err;
    }
    scope.history.pop();
    scope.backups.push(restoredData);
    scopeList[scope.id] = tempScope;
    globalScope = tempScope;
    globalScope.ox = backupOx;
    globalScope.oy = backupOy;
    globalScope.scale = backupScale;
    loading = false;
    projectSavedSet(false);
    forceResetNodesSet(true);

    // Updated restricted elements
    updateRestrictedElementsInScope();
}
// for html file
