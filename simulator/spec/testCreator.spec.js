/**
 * @jest-environment jsdom
 */

import fs from 'fs';
import path from 'path';

const creatorHtml = fs.readFileSync(path.resolve(__dirname, '../../app/views/testbench/creator.html.erb'), 'utf8');

function openCreatorPage(search = '') {
    document.body.innerHTML = creatorHtml;
    window.history.replaceState({}, '', `/testbench${search}`);
    $.fn.sortable = jest.fn();
    jest.isolateModules(() => {
        // eslint-disable-next-line global-require
        require('../src/testCreator');
    });
    window.onload();
}

function headerCells() {
    return {
        labels: $('#testBenchTable tr').eq(1).find('th span[contenteditable="true"]'),
        bitWidths: $('#testBenchTable tr').eq(2).find('td').slice(1),
    };
}

describe('Testbench creator', () => {
    test('labels are saved without the delete button text or extra whitespace', () => {
        openCreatorPage();
        const { labels } = headerCells();
        labels.eq(0).html('A&nbsp;');
        labels.eq(1).text('Y');

        const group = window.parse().groups[0];
        expect(group.inputs.map((input) => input.label)).toEqual(['A']);
        expect(group.outputs.map((output) => output.label)).toEqual(['Y']);
    });

    test('numeric labels keep their column order and bit widths', () => {
        openCreatorPage();
        window.addCase(0);
        const { labels, bitWidths } = headerCells();
        labels.eq(0).text('10');
        bitWidths.eq(0).text('2');
        labels.eq(1).text('2');
        bitWidths.eq(1).text('1');
        $('#data-table-1 tr').eq(0).find('td').slice(1)
            .eq(0)
            .text('11');

        const group = window.parse().groups[0];
        expect(group.inputs).toEqual([{ label: '10', bitWidth: 2, values: ['11'] }]);
        expect(group.outputs).toEqual([{ label: '2', bitWidth: 1, values: ['0'] }]);
    });

    test('duplicate labels keep both columns so validation can report them', () => {
        openCreatorPage();
        window.addInput();
        const { labels } = headerCells();
        labels.eq(0).text('A');
        labels.eq(1).text(' A ');

        const group = window.parse().groups[0];
        expect(group.inputs.map((input) => input.label)).toEqual(['A', 'A']);
    });

    test('CSV import passes the converted test in an encoded URL', () => {
        openCreatorPage('?scopeID=7&popUp=true');
        const csv = [
            'Title,Test Type,Input Count,Output Count',
            'Lab #3 & 100% + x,comb,1,1',
            '',
            '',
            '"INPUTS+","OUTPUTS+"',
            '"Label","A","Y"',
            '"Bitwidth","1","1"',
            '',
            'G&1 #+%',
            '"-","1","0"',
            '',
            '',
        ].join('\n');
        const expected = {
            type: 'comb',
            title: 'Lab #3 & 100% + x',
            groups: [{
                label: 'G&1 #+%',
                n: 1,
                inputs: [{ label: 'A', bitWidth: 1, values: ['1'] }],
                outputs: [{ label: 'Y', bitWidth: 1, values: ['0'] }],
            }],
        };

        Object.defineProperty(document.getElementById('csvFileInput'), 'files', { value: [new Blob([csv])] });
        const { FileReader } = window;
        window.FileReader = class {
            readAsText() {
                this.result = csv;
                this.onload();
            }
        };
        const location = Object.getOwnPropertyDescriptor(window, 'location');
        let redirect;
        Object.defineProperty(window, 'location', {
            configurable: true,
            get: () => location.get.call(window),
            set: (url) => { redirect = url; },
        });
        try {
            window.importFromCSV();
        } finally {
            Object.defineProperty(window, 'location', location);
            window.FileReader = FileReader;
        }

        const query = new URL(redirect, 'http://localhost').searchParams;
        expect(query.get('scopeID')).toBe('7');
        expect(query.get('popUp')).toBe('true');
        expect(JSON.parse(query.get('data'))).toEqual(expected);

        openCreatorPage(redirect.slice('/testbench'.length));
        expect(window.parse()).toEqual(expected);
    });
});
