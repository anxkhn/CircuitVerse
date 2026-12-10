/**
 * @jest-environment jsdom
 */

import CodeMirror from 'codemirror';
import { setup } from '../src/setup';
import simulationArea from '../src/simulationArea';
import Node from '../src/node';
import Scope, { scopeList, switchCircuit } from '../src/circuit';
import Input from '../src/modules/Input';
import Output from '../src/modules/Output';
import AndGate from '../src/modules/AndGate';
import { loadScope } from '../src/data/load';
import { backUp } from '../src/data/backupCircuit';
import { paste, selectAll } from '../src/events';
import { panStart, panStop } from '../src/listeners';
import { moveElement } from '../src/hotkey_binder/model/actions';
import { toggleLayoutMode } from '../src/layoutMode';

jest.mock('codemirror');

describe('Moving elements does not create connections', () => {
    CodeMirror.fromTextArea.mockReturnValueOnce({ setValue: (text) => {} });
    setup();

    function mouse(x, y, down) {
        Object.assign(simulationArea, {
            mouseX: x, mouseY: y, mouseXf: x, mouseYf: y, mouseDown: down, hover: undefined,
        });
        if (!down) simulationArea.selected = false;
    }

    function newScope(name) {
        globalScope = new Scope(name);
        scopeList[globalScope.id] = globalScope;
        Object.assign(simulationArea, {
            shiftDown: false, lastSelected: undefined, multipleObjectSelections: [], selected: false, groupDrag: null,
        });
        mouse(-1000, -1000, false);
    }

    function step(scope = globalScope) {
        for (let i = 0; i < updateOrder.length; i++) {
            for (let j = 0; j < scope[updateOrder[i]].length; j++) scope[updateOrder[i]][j].update();
        }
    }

    // Runs the position update pass with the mouse released, like the engine does after a drag
    function settle(scope = globalScope) {
        simulationArea.mouseDown = false;
        for (let k = 0; k < 4; k++) step(scope);
    }

    function press(x, y) {
        mouse(x, y, true);
        Object.assign(simulationArea, { mouseDownX: x, mouseDownY: y, selected: false });
        step();
    }

    function dragTo(x, y) {
        mouse(x, y, true);
        step();
    }

    // Presses through the canvas mousedown handler
    function pressCanvas(x, y) {
        mouse(x, y, true);
        panStart({ clientX: 0, clientY: 0, preventDefault() {} });
        press(x, y);
    }

    function release() {
        mouse(simulationArea.mouseX, simulationArea.mouseY, false);
        settle();
    }

    // Releases the mouse through the canvas mouseup handler
    function drop() {
        panStop({});
        settle();
    }

    function chain(points, scope = globalScope) {
        const nodes = points.map((p) => (Array.isArray(p) ? new Node(p[0], p[1], 2, scope.root) : p));
        for (let i = 0; i + 1 < nodes.length; i++) nodes[i].connect(nodes[i + 1]);
        return nodes;
    }

    function netOf(node) {
        const net = new Set([node]);
        const stack = [node];
        while (stack.length) {
            stack.pop().connections.forEach((n) => {
                if (!net.has(n)) {
                    net.add(n);
                    stack.push(n);
                }
            });
        }
        return net;
    }

    function hasDiagonalWires(scope = globalScope) {
        return scope.wires.some((w) => w.node1.absX() !== w.node2.absX() && w.node1.absY() !== w.node2.absY());
    }

    function fixture(bOutputWire = false) {
        newScope('drag');
        const a = new Input(100, 100, globalScope, 'RIGHT', 1);
        const b = new Input(100, 120, globalScope, 'RIGHT', 1);
        const g = new AndGate(200, 110, globalScope, 'RIGHT', 2, 1);
        chain([a.output1, g.inp[0]]);
        chain([b.output1, g.inp[1]]);
        let o;
        if (bOutputWire) {
            o = new Output(60, 150, globalScope, 'RIGHT', 1);
            chain([g.output1, [250, 110], [250, 150], o.inp1]);
        } else {
            o = new Output(300, 110, globalScope, 'LEFT', 1);
            chain([g.output1, o.inp1]);
        }
        settle();
        return {
            a, b, g, o,
        };
    }

    test('wire bends following a moved gate do not short two inputs', () => {
        const { a, b, g } = fixture();
        g.y += 20;
        settle();

        const netA = netOf(a.output1);
        expect(netA.has(g.inp[0])).toBe(true);
        expect(netA.has(b.output1)).toBe(false);
        expect(netA.has(g.inp[1])).toBe(false);
        expect(netOf(b.output1).has(g.inp[1])).toBe(true);
        expect(hasDiagonalWires()).toBe(false);
    });

    test('a moved gate pin landing on a wire does not join it', () => {
        const { b, g, o } = fixture(true);
        g.y += 30;
        settle();

        expect(g.inp[1].absY()).toBe(150);
        expect(netOf(g.inp[1]).has(g.output1)).toBe(false);
        expect(netOf(g.inp[1]).has(b.output1)).toBe(true);
        expect(netOf(g.output1).has(o.inp1)).toBe(true);
        expect(hasDiagonalWires()).toBe(false);
    });

    test('loading keeps the saved connections of nodes that overlap other nets', () => {
        newScope('saved');
        // An input pin on top of an unconnected output pin
        const a = new Input(100, 100, globalScope, 'RIGHT', 1);
        const oa = new Output(120, 100, globalScope, 'LEFT', 1);
        expect(a.output1.absX()).toBe(oa.inp1.absX());
        // A dangling wire end inside an unrelated wire
        const c = new Input(100, 200, globalScope, 'RIGHT', 1);
        chain([c.output1, [160, 200]]);
        const d = new Input(160, 150, globalScope, 'DOWN', 1);
        const od = new Output(160, 260, globalScope, 'UP', 1);
        chain([d.output1, od.inp1]);
        const data = JSON.parse(JSON.stringify(backUp(globalScope)));

        newScope('loaded');
        loadScope(globalScope, data);
        settle();
        const [inA, inC, inD] = globalScope.Input;
        const [outA, outD] = globalScope.Output;
        expect(netOf(inA.output1).has(outA.inp1)).toBe(false);
        expect(globalScope.nodes.some((n) => n.absX() === 160 && n.absY() === 200)).toBe(true);
        expect(netOf(inC.output1).has(inD.output1)).toBe(false);
        expect(netOf(inD.output1).has(outD.inp1)).toBe(true);
    });

    test('a newly placed element still connects to a wire end under its pin', () => {
        newScope('place');
        const a = new Input(100, 100, globalScope, 'RIGHT', 1);
        chain([a.output1, [190, 100]]);
        settle();
        const g = new AndGate(200, 110, globalScope, 'RIGHT', 2, 1);
        settle();
        expect(netOf(a.output1).has(g.inp[0])).toBe(true);
    });

    test('dragging a selected gate with its bends does not join a bend to another wire', () => {
        newScope('group');
        const a = new Input(100, 100, globalScope, 'RIGHT', 1);
        const g = new AndGate(200, 150, globalScope, 'RIGHT', 2, 1);
        const [, bend, bend2] = chain([a.output1, [140, 100], [140, 140], g.inp[0]]);
        const b = new Input(100, 130, globalScope, 'RIGHT', 1);
        const out = new Output(280, 130, globalScope, 'LEFT', 1);
        chain([b.output1, out.inp1]);
        settle();

        simulationArea.multipleObjectSelections = [g, bend, bend2];
        press(200, 150);
        dragTo(200, 180);
        release();
        expect(g.y).toBe(180);
        expect(bend.absY()).toBe(130);
        expect(netOf(a.output1).has(g.inp[0])).toBe(true);
        expect(netOf(g.inp[0]).has(b.output1)).toBe(false);
        expect(netOf(b.output1).has(out.inp1)).toBe(true);
    });

    test('dragging a double-clicked wire does not join it to another wire', () => {
        newScope('segment');
        const a = new Input(100, 100, globalScope, 'RIGHT', 1);
        const oa = new Output(200, 160, globalScope, 'LEFT', 1);
        const [, n1, n2] = chain([a.output1, [150, 100], [150, 160], oa.inp1]);
        const b = new Input(100, 130, globalScope, 'RIGHT', 1);
        const ob = new Output(250, 130, globalScope, 'LEFT', 1);
        chain([b.output1, ob.inp1]);
        settle();

        globalScope.wires.find((w) => [w.node1, w.node2].includes(n1) && [w.node1, w.node2].includes(n2)).dblclick();
        press(150, 100);
        dragTo(150, 130);
        release();
        expect(n1.absY()).toBe(130);
        expect(netOf(a.output1).has(oa.inp1)).toBe(true);
        expect(netOf(a.output1).has(b.output1)).toBe(false);
    });

    test('pasted wires and pins do not join the wires they are pasted onto', () => {
        newScope('clipboard');
        const a = new Input(100, 100, globalScope, 'RIGHT', 1);
        chain([a.output1, [160, 100]]);
        const data = JSON.parse(JSON.stringify(backUp(globalScope)));
        data.logixClipBoardData = true;
        data.scopes = [];

        newScope('paste target');
        const b = new Input(300, 50, globalScope, 'DOWN', 1);
        const out = new Output(300, 170, globalScope, 'UP', 1);
        chain([b.output1, out.inp1]);
        const c = new Input(250, 50, globalScope, 'DOWN', 1);
        chain([c.output1, [250, 100]]);
        settle();

        // The clipboard centre is (130, 100), so the dangling end lands at (300, 100) inside b's wire
        // and the pasted input's pin lands on the end of c's wire at (250, 100)
        mouse(270, 100, false);
        paste(JSON.stringify(data));
        settle();
        const pasted = globalScope.Input[2];
        expect(pasted.x).toBe(240);
        expect(netOf(pasted.output1).size).toBe(2);
        expect(netOf(b.output1).has(pasted.output1)).toBe(false);
        expect(netOf(b.output1).has(out.inp1)).toBe(true);
        expect(pasted.output1.absX()).toBe(250);
        expect(netOf(c.output1).size).toBe(2);
    });

    test('a group drag released before its last move was applied does not draw a wire', () => {
        newScope('early release');
        const a = new Input(100, 100, globalScope, 'RIGHT', 1);
        const o = new Output(200, 100, globalScope, 'LEFT', 1);
        const b = new Input(260, 100, globalScope, 'LEFT', 1);
        const g = new AndGate(200, 200, globalScope, 'RIGHT', 2, 1);
        const [, end] = chain([a.output1, [150, 100]]);
        chain([o.inp1, b.output1]);
        settle();

        simulationArea.multipleObjectSelections = [end, g];
        press(150, 100);
        dragTo(160, 100);
        // The pointer reaches the pin, but the mouseup runs before the queued update applies the move
        mouse(190, 100, true);
        drop();
        expect(end.absX()).toBe(190);
        expect(g.x).toBe(240);
        expect(netOf(a.output1).has(o.inp1)).toBe(false);
        expect(netOf(b.output1).has(o.inp1)).toBe(true);
    });

    test('pressing Shift during a group drag does not turn the drop into a wire', () => {
        newScope('shift during group drag');
        const a = new Input(100, 100, globalScope, 'RIGHT', 1);
        const o = new Output(200, 100, globalScope, 'LEFT', 1);
        const b = new Input(260, 100, globalScope, 'LEFT', 1);
        const g = new AndGate(200, 200, globalScope, 'RIGHT', 2, 1);
        const [, end] = chain([a.output1, [150, 100]]);
        chain([o.inp1, b.output1]);
        settle();

        simulationArea.multipleObjectSelections = [end, g];
        press(150, 100);
        dragTo(160, 100);
        simulationArea.shiftDown = true;
        mouse(190, 100, true);
        drop();
        expect(end.absX()).toBe(190);
        expect(g.x).toBe(240);
        expect(netOf(a.output1).has(o.inp1)).toBe(false);
        expect(netOf(b.output1).has(o.inp1)).toBe(true);
    });

    test('holding Shift before the first move of a group drag released outside the canvas does not join another net', () => {
        newScope('shift before first move');
        const a = new Input(100, 100, globalScope, 'RIGHT', 1);
        const o = new Output(200, 100, globalScope, 'LEFT', 1);
        const b = new Input(260, 100, globalScope, 'LEFT', 1);
        const g = new AndGate(160, 180, globalScope, 'RIGHT', 2, 1);
        const [, end] = chain([a.output1, [150, 100]]);
        chain([o.inp1, b.output1]);
        settle();

        simulationArea.multipleObjectSelections = [end, g];
        // A real press runs a single update pass before the first move
        panStart({ clientX: 150, clientY: 100, preventDefault() {} });
        mouse(150, 100, true);
        Object.assign(simulationArea, { mouseDownX: 150, mouseDownY: 100, selected: false });
        step();
        // With Shift held the end is moved directly instead of by the group drag loop
        simulationArea.shiftDown = true;
        mouse(190, 100, true);
        step();
        expect(end.absX()).toBe(190);
        // The mouseup lands outside the canvas; the next gesture starts on an empty spot
        pressCanvas(300, 240);
        drop();
        expect(netOf(a.output1).has(b.output1)).toBe(false);
    });

    test('a keyboard nudge during a group drag released outside the canvas does not join another net', () => {
        newScope('nudge during group drag');
        const a = new Input(100, 100, globalScope, 'RIGHT', 1);
        const o = new Output(170, 100, globalScope, 'LEFT', 1);
        const b = new Input(230, 100, globalScope, 'LEFT', 1);
        const out = new Output(150, 180, globalScope, 'UP', 1);
        const g = new AndGate(160, 220, globalScope, 'RIGHT', 2, 1);
        const [, bend] = chain([a.output1, [150, 100], out.inp1]);
        chain([o.inp1, b.output1]);
        settle();

        simulationArea.multipleObjectSelections = [bend, g];
        panStart({ clientX: 150, clientY: 100, preventDefault() {} });
        mouse(150, 100, true);
        Object.assign(simulationArea, { mouseDownX: 150, mouseDownY: 100, selected: false });
        step();
        // Shift + Right while the mouse is still held nudges the grabbed bend onto the other net's pin
        simulationArea.shiftDown = true;
        step();
        moveElement('right')();
        expect(bend.absX()).toBe(160);
        step();
        // The mouseup lands outside the canvas; the next gesture starts on an empty spot
        pressCanvas(300, 240);
        drop();
        expect(netOf(a.output1).has(b.output1)).toBe(false);
    });

    test('a keyboard nudge after a group drop still snaps a wire end onto a pin', () => {
        newScope('nudge after group drop');
        const a = new Input(100, 100, globalScope, 'RIGHT', 1);
        const o = new Output(200, 100, globalScope, 'LEFT', 1);
        const g = new AndGate(160, 220, globalScope, 'RIGHT', 2, 1);
        const [, end] = chain([a.output1, [150, 100]]);
        settle();

        simulationArea.multipleObjectSelections = [end, g];
        pressCanvas(150, 100);
        dragTo(180, 100);
        drop();
        expect(end.absX()).toBe(180);
        expect(simulationArea.lastSelected).toBe(end);
        // Shift + Right after the drop is a deliberate single-end move, as on base
        moveElement('right')();
        settle();
        expect(netOf(a.output1).has(o.inp1)).toBe(true);
    });

    test('a quick group drop does not merge a moved wire end where the pointer passed', () => {
        newScope('quick drop');
        const a = new Input(100, 100, globalScope, 'RIGHT', 1);
        const g = new AndGate(200, 200, globalScope, 'RIGHT', 2, 1);
        const [, end] = chain([a.output1, [150, 100]]);
        const [, , , other] = chain([a.output1, [110, 60], [170, 60], [170, 100]]);
        settle();

        simulationArea.multipleObjectSelections = [end, g];
        press(150, 100);
        dragTo(170, 100);
        // The pointer moves on to an empty spot, but the mouseup runs before the queued update applies the move
        mouse(190, 100, true);
        drop();
        // The update queued by the last move runs after the mouseup
        if (simulationArea.lastSelected) simulationArea.lastSelected.update();
        settle();
        expect(globalScope.allNodes).toContain(end);
        expect(globalScope.allNodes).toContain(other);
        expect(end.absX()).toBe(190);
        expect(g.x).toBe(240);
        expect(netOf(a.output1).has(end)).toBe(true);
    });

    test('a group drag released outside the canvas is settled when the next gesture starts', () => {
        newScope('outside release');
        const a = new Input(100, 100, globalScope, 'RIGHT', 1);
        const o = new Output(200, 100, globalScope, 'LEFT', 1);
        const [, end] = chain([a.output1, [150, 100]]);
        const c = new Input(100, 200, globalScope, 'RIGHT', 1);
        const [, bend] = chain([c.output1, [150, 200]]);
        const d = new Input(160, 150, globalScope, 'DOWN', 1);
        const od = new Output(160, 260, globalScope, 'UP', 1);
        chain([d.output1, od.inp1]);
        settle();

        simulationArea.multipleObjectSelections = [end, bend];
        press(150, 100);
        dragTo(160, 100);
        expect(bend.absX()).toBe(160);
        // The mouseup lands outside the canvas, so mouseDown stays set; Escape then clears the selection
        Object.assign(simulationArea, { multipleObjectSelections: [], lastSelected: undefined });
        panStart({ clientX: 0, clientY: 0, preventDefault() {} });
        expect(end.selectionDragged).toBe(false);
        expect(bend.selectionDragged).toBe(false);
        press(160, 100);
        dragTo(190, 100);
        release();
        expect(netOf(a.output1).has(o.inp1)).toBe(true);
        expect(netOf(c.output1).has(d.output1)).toBe(false);
        expect(netOf(d.output1).has(od.inp1)).toBe(true);
    });

    describe('the first press after a group drag released outside the canvas does not draw a wire', () => {
        function outsideRelease() {
            newScope('outside release click');
            const a = new Input(100, 100, globalScope, 'RIGHT', 1);
            const o = new Output(200, 100, globalScope, 'LEFT', 1);
            const b = new Input(260, 100, globalScope, 'LEFT', 1);
            const g = new AndGate(200, 200, globalScope, 'RIGHT', 2, 1);
            const [, end] = chain([a.output1, [150, 100]]);
            chain([o.inp1, b.output1]);
            settle();

            simulationArea.multipleObjectSelections = [end, g];
            press(150, 100);
            dragTo(160, 100);
            // The mouseup lands outside the canvas, so mouseDown stays set; Escape then clears the selection
            Object.assign(simulationArea, { multipleObjectSelections: [], lastSelected: undefined });
            return {
                a, o, b, end,
            };
        }

        function clickPin(circuit) {
            mouse(190, 100, true);
            panStart({ clientX: 0, clientY: 0, preventDefault() {} });
            press(190, 100);
            drop();
            expect(circuit.end.absX()).toBe(160);
            expect(netOf(circuit.a.output1).has(circuit.o.inp1)).toBe(false);
            expect(netOf(circuit.b.output1).has(circuit.o.inp1)).toBe(true);
        }

        test('when the press is the next update', () => {
            clickPin(outsideRelease());
        });

        test('when the pointer moved over the canvas first', () => {
            const circuit = outsideRelease();
            dragTo(190, 100);
            clickPin(circuit);
        });
    });

    describe('a group drag released outside the canvas', () => {
        function groupWithEnd(gateX, gateY) {
            const a = new Input(100, 100, globalScope, 'RIGHT', 1);
            const o = new Output(200, 100, globalScope, 'LEFT', 1);
            const b = new Input(260, 100, globalScope, 'LEFT', 1);
            const g = new AndGate(gateX, gateY, globalScope, 'RIGHT', 2, 1);
            const [, end] = chain([a.output1, [150, 100]]);
            chain([o.inp1, b.output1]);
            settle();
            simulationArea.multipleObjectSelections = [end, g];
            return {
                a, o, b, g, end,
            };
        }

        test('does not draw a wire after a press in another circuit', () => {
            newScope('first circuit');
            const first = globalScope;
            const second = new Scope('second circuit');
            scopeList[second.id] = second;
            const {
                a, o, b, end,
            } = groupWithEnd(200, 200);
            press(150, 100);
            dragTo(160, 100);
            // The mouseup lands outside the canvas; the user opens the other circuit and clicks in it, then comes back
            switchCircuit(second.id);
            pressCanvas(300, 200);
            drop();
            switchCircuit(first.id);
            pressCanvas(190, 100);
            drop();
            expect(end.absX()).toBe(160);
            expect(netOf(a.output1).has(o.inp1)).toBe(false);
            expect(netOf(b.output1).has(o.inp1)).toBe(true);
        });

        test('is not moved by a mouseup in another circuit', () => {
            newScope('first circuit');
            const first = globalScope;
            const second = new Scope('second circuit');
            scopeList[second.id] = second;
            const { g, end } = groupWithEnd(200, 200);
            press(150, 100);
            dragTo(160, 100);
            // The mouseup lands outside the canvas; in the other circuit a mouseup reaches the canvas
            switchCircuit(second.id);
            mouse(190, 100, true);
            drop();
            switchCircuit(first.id);
            expect(g.x).toBe(210);
            expect(end.absX()).toBe(160);
        });

        test('is not resumed by the next press when it was grabbed by an element', () => {
            newScope('element grab');
            const {
                a, o, g, end,
            } = groupWithEnd(160, 180);
            press(160, 180);
            dragTo(170, 180);
            expect(end.absX()).toBe(160);
            // The mouseup lands outside the canvas; the next gesture starts on empty canvas
            pressCanvas(300, 240);
            expect(g.x).toBe(170);
            expect(end.absX()).toBe(160);
            dragTo(330, 240);
            drop();
            expect(g.x).toBe(170);
            expect(end.absX()).toBe(160);
            expect(netOf(a.output1).has(o.inp1)).toBe(false);
        });

        test('is not moved by a mouseup in layout mode', () => {
            newScope('layout mode');
            const { g, end } = groupWithEnd(200, 200);
            press(150, 100);
            dragTo(160, 100);
            const layoutX = g.subcircuitMetadata.x;
            // The mouseup lands outside the canvas; layout mode is opened and a mouseup reaches the canvas
            document.body.insertAdjacentHTML('beforeend', '<input type="checkbox" id="toggleLayoutTitle">');
            toggleLayoutMode();
            mouse(190, 100, true);
            try {
                panStop({});
            } finally {
                toggleLayoutMode();
            }
            expect(g.subcircuitMetadata.x).toBe(layoutX);
            expect(g.x).toBe(210);
            expect(end.absX()).toBe(160);
        });
    });

    test('Select All just before a group drop moves only the objects that started the drag', () => {
        newScope('select all');
        const a = new Input(100, 100, globalScope, 'RIGHT', 1);
        const g = new AndGate(200, 200, globalScope, 'RIGHT', 2, 1);
        const [, end] = chain([a.output1, [150, 100]]);
        const c = new Input(100, 250, globalScope, 'DOWN', 1);
        const [, other] = chain([c.output1, [100, 300]]);
        settle();

        simulationArea.multipleObjectSelections = [end, g];
        press(150, 100);
        dragTo(160, 100);
        selectAll();
        mouse(170, 100, true);
        drop();
        expect(end.absX()).toBe(170);
        expect(g.x).toBe(220);
        expect(c.x).toBe(100);
        expect(other.absX()).toBe(100);
        expect(other.absY()).toBe(300);
        expect(netOf(c.output1).has(other)).toBe(true);
    });

    test('a group deselected with Escape during a drag stays where it is on release', () => {
        newScope('escape');
        const a = new Input(100, 100, globalScope, 'RIGHT', 1);
        const o = new Output(200, 100, globalScope, 'LEFT', 1);
        const g = new AndGate(200, 200, globalScope, 'RIGHT', 2, 1);
        const [, end] = chain([a.output1, [150, 100]]);
        settle();

        simulationArea.multipleObjectSelections = [end, g];
        press(150, 100);
        dragTo(160, 100);
        Object.assign(simulationArea, { multipleObjectSelections: [], lastSelected: undefined });
        mouse(190, 100, true);
        drop();
        expect(end.absX()).toBe(160);
        expect(g.x).toBe(210);
        expect(netOf(a.output1).has(o.inp1)).toBe(false);
    });

    describe('drawing wires still connects as before', () => {
        test('pin to pin', () => {
            newScope('wire');
            const a = new Input(100, 100, globalScope, 'RIGHT', 1);
            const o = new Output(200, 100, globalScope, 'LEFT', 1);
            settle();
            press(110, 100);
            dragTo(150, 100);
            dragTo(190, 100);
            release();
            expect(netOf(a.output1).has(o.inp1)).toBe(true);
        });

        test('L-shaped pin to pin', () => {
            newScope('wire');
            const a = new Input(100, 100, globalScope, 'RIGHT', 1);
            const o = new Output(200, 150, globalScope, 'LEFT', 1);
            settle();
            press(110, 100);
            dragTo(150, 100);
            dragTo(190, 150);
            release();
            expect(netOf(a.output1).has(o.inp1)).toBe(true);
            expect(hasDiagonalWires()).toBe(false);
        });

        test('ending on a wire makes a T-junction', () => {
            newScope('wire');
            const a = new Input(100, 100, globalScope, 'RIGHT', 1);
            const src = new Input(200, 50, globalScope, 'DOWN', 1);
            const out = new Output(300, 100, globalScope, 'LEFT', 1);
            chain([a.output1, out.inp1]);
            settle();
            press(200, 60);
            dragTo(200, 80);
            dragTo(200, 100);
            release();
            expect(netOf(a.output1).has(src.output1)).toBe(true);
            expect(netOf(a.output1).has(out.inp1)).toBe(true);
        });

        test('starting from the middle of a wire', () => {
            newScope('wire');
            const a = new Input(100, 100, globalScope, 'RIGHT', 1);
            const out = new Output(300, 100, globalScope, 'LEFT', 1);
            const oc = new Output(160, 150, globalScope, 'LEFT', 1);
            chain([a.output1, out.inp1]);
            settle();
            press(150, 100);
            dragTo(150, 130);
            dragTo(150, 150);
            release();
            expect(netOf(a.output1).has(oc.inp1)).toBe(true);
            expect(netOf(a.output1).has(out.inp1)).toBe(true);
        });

        test('starting at a crossing joins both wires', () => {
            newScope('wire');
            const a = new Input(100, 100, globalScope, 'RIGHT', 1);
            const b = new Input(200, 30, globalScope, 'DOWN', 1);
            const outA = new Output(300, 100, globalScope, 'LEFT', 1);
            const outB = new Output(200, 170, globalScope, 'UP', 1);
            const outC = new Output(300, 140, globalScope, 'LEFT', 1);
            chain([a.output1, outA.inp1]);
            chain([b.output1, outB.inp1]);
            settle();
            press(200, 100);
            dragTo(250, 100);
            dragTo(290, 140);
            release();
            expect(netOf(a.output1).has(outC.inp1)).toBe(true);
            expect(netOf(b.output1).has(outC.inp1)).toBe(true);
        });

        test('dragging a dangling wire end onto a pin', () => {
            newScope('wire');
            const a = new Input(100, 100, globalScope, 'RIGHT', 1);
            const o = new Output(200, 100, globalScope, 'LEFT', 1);
            chain([a.output1, [150, 100]]);
            settle();
            press(150, 100);
            dragTo(170, 100);
            dragTo(190, 100);
            release();
            expect(netOf(a.output1).has(o.inp1)).toBe(true);
        });

        test('dragging a dangling wire end onto a wire', () => {
            newScope('wire');
            const a = new Input(100, 100, globalScope, 'RIGHT', 1);
            const b = new Input(170, 50, globalScope, 'DOWN', 1);
            const ob = new Output(170, 170, globalScope, 'UP', 1);
            chain([a.output1, [150, 100]]);
            chain([b.output1, ob.inp1]);
            settle();
            press(150, 100);
            dragTo(160, 100);
            dragTo(170, 100);
            release();
            expect(netOf(a.output1).has(b.output1)).toBe(true);
            expect(netOf(b.output1).has(ob.inp1)).toBe(true);
        });

        test('dragging a wire end that is the only selected object onto a pin', () => {
            newScope('wire');
            const a = new Input(100, 100, globalScope, 'RIGHT', 1);
            const o = new Output(200, 100, globalScope, 'LEFT', 1);
            const [, end] = chain([a.output1, [150, 100]]);
            settle();
            // Shift-clicking the end, or Shift + an arrow key, leaves it as a one-object selection
            simulationArea.multipleObjectSelections = [end];
            press(150, 100);
            dragTo(170, 100);
            dragTo(190, 100);
            release();
            expect(netOf(a.output1).has(o.inp1)).toBe(true);
        });

        test('moving a selected wire end onto a pin with the keyboard', () => {
            newScope('wire');
            const a = new Input(100, 100, globalScope, 'RIGHT', 1);
            const o = new Output(200, 100, globalScope, 'LEFT', 1);
            const [, end] = chain([a.output1, [180, 100]]);
            settle();
            // Shift + Right adds the selected node to the selection and moves it one grid step
            simulationArea.lastSelected = end;
            simulationArea.multipleObjectSelections = [end];
            end.x += 10;
            settle();
            expect(netOf(a.output1).has(o.inp1)).toBe(true);
        });
    });
});
