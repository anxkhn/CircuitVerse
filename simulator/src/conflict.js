/* eslint-disable import/no-cycle */
/**
 * Reporting of simulation conflicts: bus contentions, bitwidth mismatches and
 * runaway simulations. Unlike showError, the message stays until the conflict
 * is resolved or the user closes it, and the nodes, wires and elements involved
 * are outlined in red on the canvas.
 * @category conflict
 */
import simulationArea from './simulationArea';
import {
    arc, correctWidth, drawLine, rect2,
} from './canvasApi';
import {
    errorDetectedSet, errorFromConflictGet, gridUpdateSet, scheduleUpdate, updateCanvasSet,
    updateSimulationSet,
} from './engine';
import { scopeList } from './circuit';
import { showError } from './utils';

// Conflict found by the last simulation of each circuit:
// { type, message, nodes: Set<Node>, elements: Array<CircuitElement>, drivers, wiring, dismissed }
const conflicts = new Map();
// Closed conflict of each circuit dropped after an edit, kept so that it stays
// closed if the edit did not change its drivers
const closedConflicts = new WeakMap();
// Circuits to simulate from reset nodes on their next run: wires that settled
// before may hide a fault that is still there. Kept per circuit so that a run
// of another circuit does not use it up.
const resetPending = new WeakSet();
// Circuit being simulated by play(), the one new conflicts belong to
let simulatedScope;
// Circuit viewed at the last refreshConflict()
let viewedScope;
// Message currently shown
let shownMessage;
// Numbers of nodes and elements, for wiring() and driverKey()
const objectIds = new WeakMap();
let objectCount = 0;

/**
 * Nodes connected to node by wires or paired tunnels, also across subcircuit
 * boundaries unless scope is given.
 */
function connectedNodes(node, scope) {
    const nodes = new Set([node]);
    const stack = [node];
    const visit = (next) => {
        if (!nodes.has(next) && (!scope || next.scope === scope)) {
            nodes.add(next);
            stack.push(next);
        }
    };
    while (stack.length) {
        const current = stack.pop();
        current.connections.forEach(visit);
        if (current.parent.objectType === 'Tunnel') {
            const tunnel = current.parent;
            const paired = tunnel.scope.tunnelList[tunnel.identifier] || [];
            paired.forEach((other) => visit(other.inp1));
        }
    }
    return nodes;
}

function isPin(node) {
    return node.parent !== node.scope.root;
}

function isDriver(node) {
    return node.type === NODE_OUTPUT && node.isValueUpstream
        && node.parent.objectType !== 'SubCircuit' && !node.subcircuitOverride;
}

// Circuit names are stored HTML escaped
function unescapeHtml(html) {
    const textarea = document.createElement('textarea');
    textarea.innerHTML = html;
    return textarea.value;
}

function describe(element) {
    if (element.objectType === 'SubCircuit') return `SubCircuit "${unescapeHtml(element.localScope.name)}"`;
    let name = element.objectType;
    const label = element.objectType === 'Tunnel' ? element.identifier : element.label;
    if (label) name += ` "${label}"`;
    if (element.scope !== simulatedScope) name += ` in subcircuit "${unescapeHtml(element.scope.name)}"`;
    return name;
}

function joinNames(names) {
    if (names.length < 2) return names.join('');
    return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function containsScope(subcircuit, scope) {
    return subcircuit.localScope === scope
        || subcircuit.localScope.SubCircuit.some((sub) => containsScope(sub, scope));
}

/**
 * The element itself if it is in scope, otherwise the subcircuit in scope
 * that contains it.
 */
function visibleElement(element, scope) {
    if (element.scope === scope) return element;
    return scope.SubCircuit.find((sub) => containsScope(sub, element.scope));
}

function sameItems(a, b) {
    const set = new Set(b);
    return a.size === set.size && [...a].every((item) => set.has(item));
}

/**
 * Same conflict as previous: the same drivers on each wire or, if none are
 * known, the same nodes. A passive branch added to the wire does not make it a
 * new conflict.
 */
function sameConflict(previous, type, nodes, drivers) {
    if (previous.type !== type) return false;
    if (drivers) return previous.drivers === drivers;
    return sameItems(previous.nodes, nodes);
}

function objectId(object) {
    if (!objectIds.has(object)) objectIds.set(object, ++objectCount);
    return objectIds.get(object);
}

/**
 * The driving pins (or elements) of each wire in a fixed order, so that drivers moved to
 * another wire make a different key.
 */
function driverKey(groups) {
    return groups.filter((group) => group.length)
        .map((group) => [...new Set(group.map(objectId))].sort((a, b) => a - b).join(' '))
        .sort()
        .join();
}

/**
 * Changes when nodes are deleted, connected to other nodes, their element is
 * resized, a tunnel is renamed or gets paired differently, or they are no
 * longer part of scope (subcircuit rebuild). Wire junctions take the bit width
 * of what reaches them, so only pin widths count.
 */
function wiring(nodes, scope) {
    if (![...nodes].every((node) => !node.deleted && visibleElement(node.parent, scope))) return undefined;
    return [...nodes].map((node) => {
        const peers = node.connections.map(objectId).sort((a, b) => a - b).join(' ');
        let pin = isPin(node) ? node.bitWidth : '';
        if (node.parent.objectType === 'Tunnel') {
            const tunnel = node.parent;
            const paired = tunnel.scope.tunnelList[tunnel.identifier] || [];
            pin += ` ${JSON.stringify(tunnel.identifier)} ${paired.length}`;
        }
        return `${peers}:${pin}`;
    }).join();
}

/**
 * Centers the view on the conflict of the circuit being viewed.
 */
export function focusConflict() {
    const conflict = conflicts.get(globalScope);
    if (!conflict) return;
    const points = [...conflict.nodes]
        .filter((node) => node.scope === globalScope && !node.deleted)
        .map((node) => [node.absX(), node.absY()]);
    conflict.elements.forEach((element) => {
        const visible = !element.deleted && visibleElement(element, globalScope);
        if (visible) points.push([visible.x, visible.y]);
    });
    if (!points.length) return;
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    const x = (Math.min(...xs) + Math.max(...xs)) / 2;
    const y = (Math.min(...ys) + Math.max(...ys)) / 2;
    globalScope.ox = width / 2 - x * globalScope.scale;
    globalScope.oy = height / 2 - y * globalScope.scale;
    gridUpdateSet(true);
    updateCanvasSet(true);
    scheduleUpdate(1);
}

function showConflict() {
    const conflict = conflicts.get(globalScope);
    const message = conflict && !conflict.dismissed ? conflict.message : undefined;
    if (message === shownMessage) return;
    shownMessage = message;
    $('#conflictMessage').remove();
    if (message === undefined) return;
    const $message = $("<div class='alert alert-danger' role='alert' id='conflictMessage'><span></span> <button type='button' class='btn btn-sm btn-danger'>Show</button> <button type='button' class='btn-close' aria-label='Close'></button></div>");
    $message.find('span').text(message);
    $message.find('.btn-danger').on('click', focusConflict);
    $message.find('.btn-close').on('click', () => {
        const current = conflicts.get(globalScope);
        if (current) current.dismissed = true;
        showConflict();
    });
    $('#MessageDiv').append($message);
}

/**
 * Called by update() before simulating. Drops conflicts whose circuit was
 * replaced (undo, redo, load) or edited where the conflict is (deletion,
 * rewiring, subcircuit rebuild). Then, if the conflict of the viewed circuit
 * was dropped or another circuit is viewed, simulates it again from scratch:
 * the pause left by a conflict elsewhere must not block this circuit, and a
 * conflict that is still there is found and shown again. Pauses left by other
 * errors stay until the canvas is clicked.
 */
export function refreshConflict() {
    let retry = globalScope !== viewedScope;
    viewedScope = globalScope;
    conflicts.forEach((conflict, scope) => {
        const kept = scopeList[scope.id] === scope;
        if (kept && wiring(conflict.nodes, scope) === conflict.wiring) return;
        conflicts.delete(scope);
        if (kept && conflict.dismissed) closedConflicts.set(scope, conflict);
        if (scope === globalScope) retry = true;
    });
    if (retry) {
        if (errorFromConflictGet()) errorDetectedSet(false);
        resetPending.add(globalScope);
        updateSimulationSet(true);
        updateCanvasSet(true);
    }
    showConflict();
}

/**
 * @param {Array<Array<Node|CircuitElement>>} groups - driving pins (or elements) per wire, for dismissal
 */
function report(type, message, nodes, elements, groups = [elements]) {
    const drivers = driverKey(groups);
    const previous = conflicts.get(simulatedScope) || closedConflicts.get(simulatedScope);
    const dismissed = !!previous && previous.dismissed && sameConflict(previous, type, nodes, drivers);
    closedConflicts.delete(simulatedScope);
    conflicts.set(simulatedScope, {
        type, message, nodes, elements, drivers, wiring: wiring(nodes, simulatedScope), dismissed,
    });
    // The run after the pause must reach the fault again, also behind wires that settled before
    resetPending.add(simulatedScope);
    // A circuit not on screen gets the passing alert and pause it always got
    if (simulatedScope === globalScope) errorDetectedSet(true, true);
    else showError(message);
    updateCanvasSet(true);
    showConflict();
}

/**
 * Called by play() before simulating scope.
 * @returns {boolean} whether scope must be simulated from reset nodes
 */
export function startConflictCheck(scope) {
    simulatedScope = scope;
    return resetPending.delete(scope);
}

/**
 * Removes the conflict of the simulated circuit, called when its simulation
 * finishes without conflicts.
 */
export function clearConflict() {
    closedConflicts.delete(simulatedScope);
    if (!conflicts.delete(simulatedScope)) return;
    updateCanvasSet(true);
    showConflict();
}

/**
 * @param {Array} pairs - [ourNode, theirNode] pairs from contentionPending.nodes()
 */
export function reportContention(pairs) {
    const nets = [];
    pairs.forEach(([ourNode, theirNode]) => {
        let net = nets.find((n) => n.nodes.has(ourNode));
        if (!net) {
            net = { nodes: connectedNodes(ourNode), widths: false };
            nets.push(net);
        }
        if (ourNode.bitWidth !== theirNode.bitWidth) net.widths = true;
    });
    const nodes = new Set();
    const drivers = [];
    const groups = [];
    const clauses = [];
    nets.forEach((net) => {
        net.nodes.forEach((node) => nodes.add(node));
        const netDrivers = [...new Set([...net.nodes].filter(isDriver).map((node) => node.parent))];
        drivers.push(...netDrivers);
        // Key dismissal on the driving pins, so moving a wire to another pin of the same element reopens it
        groups.push([...net.nodes].filter(isDriver));
        if (netDrivers.length > 1) {
            clauses.push(`${joinNames(netDrivers.map(describe).sort())} drive the same wire with different ${net.widths ? 'bit widths' : 'values'}`);
        }
    });
    let message = 'Contention Error: One or more bus contentions in the circuit (check highlighted nodes)';
    if (clauses.length) {
        message = `Contention Error: ${clauses.sort().join('; ')}`;
        if (clauses.length < nets.length) message += '; more contentions are highlighted';
    }
    report('contention', message, nodes, drivers, groups);
}

/**
 * @param {Node} node - node whose bitwidth differs from its connected node other
 * @param {Node} other
 */
export function reportBitWidthMismatch(node, other) {
    const nodes = connectedNodes(node, node.scope);
    if (!nodes.has(other)) connectedNodes(other, other.scope).forEach((n) => nodes.add(n));
    const pins = [...nodes].filter(isPin);
    const names = [...new Set(pins.map((pin) => `${describe(pin.parent)} (${pin.bitWidth} bit${pin.bitWidth > 1 ? 's' : ''})`))].sort();
    const message = names.length > 1
        ? `BitWidth Error: ${joinNames(names)} are connected but have different bit widths`
        : `BitWidth Error: ${node.bitWidth} and ${other.bitWidth}`;
    report('bitwidth', message, nodes, pins.map((pin) => pin.parent));
}

/**
 * @param {CircuitElement|Node} elem - the last element or node simulated before giving up
 */
export function reportStackLimit(elem) {
    const message = 'Simulation Stack limit exceeded: maybe due to cyclic paths or contention';
    const element = elem.objectType === 'Node' ? elem.parent : elem;
    if (element !== element.scope.root) {
        report('stack', `${message} (last simulated: ${describe(element)})`, new Set(element.nodeList), [element]);
        return;
    }
    // A wire junction: point at the wire and the elements on it
    const nodes = connectedNodes(elem, elem.scope);
    const elements = [...new Set([...nodes].filter(isPin).map((pin) => pin.parent))];
    report('stack', elements.length ? `${message} (last simulated: the wire connected to ${joinNames(elements.map(describe).sort())})` : message, nodes, elements);
}

/**
 * Draws the red highlight of the conflict of scope on top of it.
 * @param {Scope} scope - the circuit being rendered
 */
export function drawConflict(scope) {
    const conflict = conflicts.get(scope);
    if (!conflict) return;
    const ctx = simulationArea.context;
    const { nodes } = conflict;
    scope.wires.forEach((wire) => {
        if (nodes.has(wire.node1) && nodes.has(wire.node2)) {
            drawLine(ctx, wire.node1.absX(), wire.node1.absY(), wire.node2.absX(), wire.node2.absY(), 'rgba(255, 0, 0, 0.5)', 8);
        }
    });
    ctx.strokeStyle = 'rgba(255, 0, 0, 0.8)';
    ctx.lineWidth = correctWidth(3);
    nodes.forEach((node) => {
        if (node.scope !== scope || node.deleted || !isPin(node)) return;
        ctx.beginPath();
        arc(ctx, node.absX(), node.absY(), 10, 0, Math.PI * 2, 0, 0, 'RIGHT');
        ctx.stroke();
    });
    new Set(conflict.elements.map((element) => visibleElement(element, scope))).forEach((element) => {
        if (!element) return;
        ctx.beginPath();
        rect2(ctx, -element.leftDimensionX - 5, -element.upDimensionY - 5, element.leftDimensionX + element.rightDimensionX + 10, element.upDimensionY + element.downDimensionY + 10, element.x, element.y, [element.direction, 'RIGHT'][+element.directionFixed]);
        ctx.stroke();
    });
}
