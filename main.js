const { Plugin, MarkdownView, PluginSettingTab, Setting, Notice, TFile } = require('obsidian');

const DEFAULT_SETTINGS = {
	enabled: false,
	targetPath: '',
	heading: '## ✔️ 已完成',
};

const CHECKED_TASK_RE = /^\s*[-*+]\s+\[[xX]\]/;
const FENCE_RE = /^\s*(`{3,}|~{3,})/;

function cleanPath(path) {
	return String(path || '')
		.trim()
		.replace(/\\/g, '/')
		.replace(/^\/+|\/+$/g, '');
}

function getBodyStart(lines) {
	if (lines.length === 0) return 0;
	const firstLine = lines[0].replace(/^﻿/, '').trim();
	if (firstLine !== '---') return 0;

	for (let i = 1; i < lines.length; i++) {
		const line = lines[i].trim();
		if (line === '---' || line === '...') return i + 1;
	}
	return 0;
}

function getFenceMarker(line) {
	const match = FENCE_RE.exec(line);
	return match ? match[1] : null;
}

function findHeadingIndex(lines, heading, start) {
	let fence = null;
	let found = -1;

	for (let i = start; i < lines.length; i++) {
		const marker = getFenceMarker(lines[i]);

		if (fence) {
			if (marker && marker[0] === fence[0] && marker.length >= fence.length) {
				fence = null;
			}
			continue;
		}

		if (marker) {
			fence = marker;
			continue;
		}

		if (lines[i].trim() === heading) found = i;
	}
	return found;
}

function collectCheckedTaskIndexes(lines, start, limit) {
	const indexes = [];
	let fence = null;

	for (let i = start; i < limit; i++) {
		const marker = getFenceMarker(lines[i]);

		if (fence) {
			if (marker && marker[0] === fence[0] && marker.length >= fence.length) {
				fence = null;
			}
			continue;
		}

		if (marker) {
			fence = marker;
			continue;
		}

		if (CHECKED_TASK_RE.test(lines[i])) indexes.push(i);
	}
	return indexes;
}

/**
 * 把「已完成标题」上方的已勾选任务移动到标题下方。
 * 标题不存在则在末尾创建。跳过 YAML frontmatter 和 fenced code block。
 *
 * @param {string} doc
 * @param {string} heading
 * @returns {{ newDoc: string, firstMovedLine: number } | null}
 */
function buildMovedDoc(doc, heading) {
	const HEADING = (heading || '## ✔️ 已完成').trim();
	const lines = doc.split('\n');
	const bodyStart = getBodyStart(lines);
	const headingIdx = findHeadingIndex(lines, HEADING, bodyStart);
	const limit = headingIdx === -1 ? lines.length : headingIdx;
	const checked = collectCheckedTaskIndexes(lines, bodyStart, limit);
	if (checked.length === 0) return null;

	// 删除标题上方的已勾选任务行。
	const checkedSet = new Set(checked);
	const newLines = [];
	for (let i = 0; i < lines.length; i++) {
		if (checkedSet.has(i)) continue;
		newLines.push(lines[i]);
	}

	// 重新定位标题；不存在则在末尾创建。
	const newBodyStart = getBodyStart(newLines);
	let hIdx = findHeadingIndex(newLines, HEADING, newBodyStart);
	if (hIdx === -1) {
		if (newLines.length > 0 && newLines[newLines.length - 1].trim() !== '') newLines.push('');
		newLines.push(HEADING);
		hIdx = newLines.length - 1;
	}

	// 保证标题前有空行。
	if (hIdx > 0 && newLines[hIdx - 1].trim() !== '') {
		newLines.splice(hIdx, 0, '');
		hIdx += 1;
	}

	// 找已完成节的结尾（下一个标题或 EOF）。
	let insertIdx = newLines.length;
	for (let i = hIdx + 1; i < newLines.length; i++) {
		if (/^#{1,6}\s/.test(newLines[i])) {
			insertIdx = i;
			break;
		}
	}

	// 保证下一个标题前有空行。
	if (insertIdx < newLines.length && newLines[insertIdx - 1].trim() !== '') {
		newLines.splice(insertIdx, 0, '');
		insertIdx += 1;
	}

	// 把被移出的行按原顺序追加到节末。
	const movedTasks = checked.map((i) => lines[i]);
	newLines.splice(insertIdx, 0, ...movedTasks);

	return { newDoc: newLines.join('\n'), firstMovedLine: insertIdx };
}

class TaskAutoMovePlugin extends Plugin {
	async onload() {
		await this.loadSettings();
		this.debounceTimer = null;
		this.readingMoveTimers = new Map();

		this.addSettingTab(new TaskAutoMoveSettingTab(this.app, this));

		this.registerEvent(
			this.app.workspace.on('editor-change', (editor, info) => {
				if (!this.settings.enabled) return;
				if (!info || !info.file) return;

				const target = cleanPath(this.settings.targetPath);
				if (target && cleanPath(info.file.path) !== target) return;

				if (this.debounceTimer) window.clearTimeout(this.debounceTimer);
				this.debounceTimer = window.setTimeout(() => {
					this.moveCheckedTasks(editor);
				}, 350);
			})
		);

		// 阅读模式没有 editor-change 事件：勾选 checkbox 只会修改文件。
		// 监听文件修改，在阅读模式下补一次自动移动。
		this.registerEvent(
			this.app.vault.on('modify', (file) => {
				if (!(file instanceof TFile)) return;
				if (!this.settings.enabled) return;
				if (!this.isTargetPath(file.path)) return;

				const view = this.getActiveMarkdownView();
				if (!view || !view.file) return;
				if (cleanPath(view.file.path) !== cleanPath(file.path)) return;

				const mode = typeof view.getMode === 'function' ? view.getMode() : 'source';
				if (mode !== 'preview') return;

				this.scheduleReadingMove(file);
			})
		);

		this.addCommand({
			id: 'enable-auto-move-for-current-note',
			name: '为当前笔记启用自动移动',
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file) return false;
				if (!checking) {
					this.settings.targetPath = cleanPath(file.path);
					this.settings.enabled = true;
					this.saveSettings().then(() => {
						new Notice(`已为当前笔记启用 Task Auto Move：${file.path}`);
					});
				}
				return true;
			},
		});

		this.addCommand({
			id: 'move-checked-tasks',
			name: '把已勾选任务移动到下方折叠标题',
			checkCallback: (checking) => {
				const view = this.getActiveMarkdownView();
				if (!view || !view.file) return false;
				if (!this.isTargetPath(view.file.path)) return false;

				if (!checking) {
					const mode = typeof view.getMode === 'function' ? view.getMode() : 'source';
					if (mode === 'preview') {
						this.moveCheckedTasksInFile(view.file);
					} else {
						this.moveCheckedTasks(view.editor);
					}
				}
				return true;
			},
		});
	}

	onunload() {
		if (this.debounceTimer) {
			window.clearTimeout(this.debounceTimer);
			this.debounceTimer = null;
		}
		for (const timer of this.readingMoveTimers.values()) {
			window.clearTimeout(timer);
		}
		this.readingMoveTimers.clear();
	}

	getActiveMarkdownView() {
		try {
			const view = this.app.workspace.getActiveViewOfType(MarkdownView);
			if (view) return view;
		} catch (error) {
			/* fall through */
		}

		const activeFile = this.app.workspace.getActiveFile();
		if (!activeFile) return null;
		const activePath = cleanPath(activeFile.path);
		const leaf = this.app.workspace
			.getLeavesOfType('markdown')
			.find(
				(candidate) =>
					candidate.view &&
					candidate.view.file &&
					cleanPath(candidate.view.file.path) === activePath
			);
		return leaf ? leaf.view : null;
	}

	isTargetPath(path) {
		const target = cleanPath(this.settings.targetPath);
		return !target || cleanPath(path) === target;
	}

	scheduleReadingMove(file) {
		const key = cleanPath(file.path);
		const existing = this.readingMoveTimers.get(key);
		if (existing) window.clearTimeout(existing);

		const timer = window.setTimeout(() => {
			this.readingMoveTimers.delete(key);
			this.moveCheckedTasksInFile(file);
		}, 220);
		this.readingMoveTimers.set(key, timer);
	}

	async moveCheckedTasksInFile(file) {
		if (!this.settings.enabled) return;
		if (!(file instanceof TFile)) return;
		if (!this.isTargetPath(file.path)) return;

		let data;
		try {
			data = await this.app.vault.read(file);
		} catch (error) {
			return;
		}

		const result = buildMovedDoc(data, this.settings.heading);
		if (!result || result.newDoc === data) return;

		await this.app.vault.process(file, (content) => {
			const current = buildMovedDoc(content, this.settings.heading);
			return current ? current.newDoc : content;
		});
	}

	moveCheckedTasks(editor) {
		const doc = editor.getValue();
		const result = buildMovedDoc(doc, this.settings.heading);
		if (!result || result.newDoc === doc) return;

		editor.setValue(result.newDoc);
		editor.setCursor({ line: result.firstMovedLine, ch: 0 });
	}

	async loadSettings() {
		const data = (await this.loadData()) || {};
		this.settings = Object.assign({}, DEFAULT_SETTINGS, data);
		this.settings.targetPath = cleanPath(this.settings.targetPath);
		this.settings.heading =
			String(this.settings.heading || '').trim() || DEFAULT_SETTINGS.heading;
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}
}

class TaskAutoMoveSettingTab extends PluginSettingTab {
	constructor(app, plugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display() {
		const { containerEl } = this;
		containerEl.empty();

		containerEl.createEl('h2', { text: 'Task Auto Move 设置' });
		containerEl.createEl('p', {
			cls: 'setting-item-description',
			text: '勾选任务后，插件会把该任务移动到“已完成”标题下方。编辑模式和阅读模式都支持。此插件会修改笔记内容，建议先设置目标文件，再启用。',
		});

		new Setting(containerEl)
			.setName('启用')
			.setDesc('开启后，编辑模式或阅读模式中勾选的任务都会被移动到下方“已完成”标题下。')
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.enabled).onChange(async (value) => {
					this.plugin.settings.enabled = value;
					await this.plugin.saveSettings();
				})
			);

		new Setting(containerEl)
			.setName('目标文件')
			.setDesc('只处理此文件（相对 Vault 根的路径）。留空则应用到所有笔记。')
			.addText((text) =>
				text
					.setPlaceholder('folder/note.md')
					.setValue(this.plugin.settings.targetPath)
					.onChange(async (value) => {
						this.plugin.settings.targetPath = cleanPath(value);
						await this.plugin.saveSettings();
					})
			)
			.addExtraButton((button) =>
				button
					.setIcon('crosshair')
					.setTooltip('使用当前打开的笔记')
					.onClick(async () => {
						const file = this.app.workspace.getActiveFile();
						if (!file) {
							new Notice('当前没有打开的笔记。');
							return;
						}
						this.plugin.settings.targetPath = cleanPath(file.path);
						await this.plugin.saveSettings();
						this.display();
					})
			);

		new Setting(containerEl)
			.setName('已完成标题')
			.setDesc('勾选条目会移动到该标题下；不存在时自动创建。')
			.addText((text) =>
				text
					.setPlaceholder('## ✔️ 已完成')
					.setValue(this.plugin.settings.heading)
					.onChange(async (value) => {
						this.plugin.settings.heading =
							String(value || '').trim() || DEFAULT_SETTINGS.heading;
						await this.plugin.saveSettings();
					})
			);
	}
}

TaskAutoMovePlugin._internals = {
	buildMovedDoc,
	cleanPath,
	findHeadingIndex,
	collectCheckedTaskIndexes,
};

module.exports = TaskAutoMovePlugin;
