import { describe, expect, it } from 'vitest';
import { parseDiagram, screenToHtml, screenToXaml, withParts, DEFAULT_LIBRARY, DEFAULT_PARTS } from '../src/index.js';

const screen = [
  `use "${DEFAULT_LIBRARY}"`,
  '',
  'free {',
  '  frame    frame:',
  '  title    title:"ログイン"',
  '  idField  ""',
  '  idLabel  label:"ID"',
  '  idBox    textbox:',
  '  keepRow  ""',
  '  keepBox  checkbox:',
  '  keepText label:"保持する"',
  '  people   list: {',
  '    - 山田*',
  '    - 鈴木',
  '  }',
  '  submit   primary:"送信"',
  '  note     label:"手で置いた注記"',
  '}',
  '',
  'layout {',
  '  frame @ (0, 0) 400x400',
  '  note @ (300, 360) 80x18',
  '  stack frame (down; gap: 10; pad: 20) { title ; idField ; keepRow ; people ; submit }',
  '  grid idField (cols: auto, 1fr; gap: 8; pad: 0) {',
  '    idLabel ; idBox',
  '  }',
  '  stack keepRow (right; gap: 6; pad: 0) { keepBox ; keepText }',
  '}',
  '',
].join('\n');

const drawing = () => withParts(parseDiagram(screen), path => (path === DEFAULT_LIBRARY ? DEFAULT_PARTS : undefined));

describe('画面を XAML（WPF）にする', () => {
  it('stack は StackPanel、grid は Grid、部品はそのコントロールになる', () => {
    const xaml = screenToXaml(drawing(), { title: 'ログイン', className: 'App.LoginWindow' });
    expect(xaml).toContain('<Window x:Class="App.LoginWindow"');
    // The frame's padding is the Border's, not a margin on what it holds.
    expect(xaml).toMatch(/<Border x:Name="frame"[^>]* Padding="20">\n\s*<StackPanel>/);
    expect(xaml).toMatch(/<Grid x:Name="idField"[^>]*>/);
    expect(xaml).toContain('<ColumnDefinition Width="Auto" />');
    expect(xaml).toContain('<ColumnDefinition Width="*" />');
    // The gap between columns is a column of its own: the cells carry no margin.
    expect(xaml).toContain('<ColumnDefinition Width="8" />');
    expect(xaml).toContain('<TextBox x:Name="idBox" Grid.Row="0" Grid.Column="2" />');
    // The check box takes the words drawn beside it.
    // A row left with only that check box is no row: no StackPanel holds it alone.
    expect(xaml).toContain('<CheckBox x:Name="keepBox" Margin="0,0,0,10" Content="保持する" />');
    expect(xaml).not.toContain('x:Name="keepText"');
    expect(xaml).not.toContain('x:Name="keepRow"');
    expect(xaml).toContain('<ListBoxItem Content="山田" IsSelected="True" />');
    // The last of a stack has no gap after it.
    expect(xaml).toContain('<Button x:Name="submit" Content="送信" IsDefault="True" />');
  });

  it('同じ見た目は Window.Resources に一度だけ書き、項目ごとには書かない', () => {
    const xaml = screenToXaml(drawing());
    expect(xaml).toContain('<Style TargetType="Button">');
    expect(xaml).toContain('<Setter Property="Padding" Value="12,4" />');
    expect(xaml).not.toMatch(/<Button [^>]*Padding=/);
    expect(xaml).not.toMatch(/<TextBlock [^>]*TextWrapping=/);
    // Kinds the screen does not use get no style.
    expect(xaml).not.toContain('<Style TargetType="RadioButton">');
  });

  it('描いた値はコメントではなく d:Text で、デザイナーにだけ出す', () => {
    const source = screen.replace("idBox    textbox:", 'idBox    textbox:"yamada@example.co.jp"');
    const xaml = screenToXaml(withParts(parseDiagram(source), path => (path === DEFAULT_LIBRARY ? DEFAULT_PARTS : undefined)));
    expect(xaml).toContain('mc:Ignorable="d"');
    expect(xaml).toContain('xmlns:d="http://schemas.microsoft.com/expression/blend/2008"');
    expect(xaml).toMatch(/<TextBox x:Name="idBox"[^>]* d:Text="yamada@example.co.jp" \/>/);
    expect(xaml).not.toContain('<!--');
  });

  it('並べ方の無いものは、描いた位置に Canvas で置く', () => {
    const xaml = screenToXaml(drawing());
    expect(xaml).toMatch(/<TextBlock x:Name="note" Canvas.Left="300" Canvas.Top="360"/);
  });
});

describe('画面を HTML にする', () => {
  it('並びは flex と grid、部品はフォームの要素になる', () => {
    const html = screenToHtml(drawing(), { title: 'ログイン', locale: 'ja' });
    expect(html).toContain('<h1 id="title"');
    expect(html).toContain('grid-template-columns:auto 1fr');
    expect(html).toContain('<input id="idBox" type="text"');
    expect(html).toContain('<input id="keepBox" type="checkbox"> 保持する</label>');
    expect(html).toContain('<button id="submit" type="button" class="primary"');
    expect(html).toContain('position:absolute;left:300px;top:360px');
  });
});

describe('ラジオボタンのグループ', () => {
  const source = [
    `use "${DEFAULT_LIBRARY}"`, '', 'free {', '  frame frame:', '  sex radios:"性別" {', '    - 男性 *', '    - 女性', '  }', '}', '',
    'layout {', '  frame @ (0, 0) 300x200', '  stack frame (down; pad: 10) { sex }', '}', '',
  ].join('\n');
  const file = () => withParts(parseDiagram(source), path => (path === DEFAULT_LIBRARY ? DEFAULT_PARTS : undefined));

  it('HTML では fieldset と legend、同じ name のラジオボタンになる', () => {
    const html = screenToHtml(file(), { title: '登録' });
    expect(html).toContain('<legend>性別</legend>');
    expect(html).toMatch(/<input type="radio" name="sex" checked> 男性/);
    expect(html).toMatch(/<input type="radio" name="sex"> 女性/);
  });

  it('XAML では GroupBox の中の RadioButton になる', () => {
    const xaml = screenToXaml(file(), { title: '登録', className: 'App.Window' });
    expect(xaml).toContain('<GroupBox x:Name="sex"');
    expect(xaml).toContain('Header="性別"');
    expect(xaml).toContain('<RadioButton GroupName="sex" Content="男性" IsChecked="True" />');
    expect(xaml).toContain('<StackPanel>');
  });

  it('横並び（orientation: horizontal）は横向きの並びで書き出す', () => {
    const across = withParts(parseDiagram(`${source}\nstyle {\n  sex { orientation: horizontal }\n}\n`),
      path => (path === DEFAULT_LIBRARY ? DEFAULT_PARTS : undefined));
    expect(screenToHtml(across, { title: '登録' })).toContain('<fieldset id="sex" class="across"');
    expect(screenToXaml(across, { title: '登録', className: 'App.Window' })).toContain('<StackPanel Orientation="Horizontal">');
  });
});
