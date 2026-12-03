// 偏好设置（模态框）：一节一组蓝灰标题，一行「左标签 + 右控件」，行下灰字说明。
// 只负责界面；读写 .settings.json 与重启引擎都在 App 里（通过 props 的回调）。

import { Image, Text, View, type JSX } from "nsh";
import { Menu } from "nsh/desktop";
import { Button, Dialog } from "nsh/base";
import type { ViewRef } from "nsh";
import chevronDownGray from "./assets/chevron-down-gray.svg";
import type { EngineName } from "./types";

export type PrefFlag = "files" | "problems" | "outline";

/** 小节标题。 */
function PrefSection(props: { title: string; children: JSX.Element }) {
  return (
    <View class="mb-10 flex-col">
      <Text class="mb-4 text-base font-semibold" style={{ color: "#6B7280" }}>{props.title}</Text>
      {props.children}
    </View>
  );
}

/** 一行：左边标签，右边控件（靠右排）。 */
function PrefLine(props: { label: string; children: JSX.Element }) {
  return (
    <View class="flex-row items-center justify-between py-3">
      <Text class="text-base" style={{ color: "#333333" }}>{props.label}</Text>
      <View class="flex-row items-center gap-3">{props.children}</View>
    </View>
  );
}

/** 控件下面的灰色说明。 */
function PrefHint(props: { text: string }) {
  return <Text class="mt-3 text-sm" style={{ color: "#8A9099" }}>{props.text}</Text>;
}

/** 下拉框样式的选择控件：点击在它下面弹菜单，选中项打勾。 */
function PrefDropdown(props: { width: number; value: string; options: { id: string; label: string }[]; onSelect: (id: string) => void }) {
  let node: ViewRef | undefined;
  const open = async () => {
    const m = await node?.measure();
    if (!m) return;
    await Menu.popup(
      props.options.map((o) => ({ label: o.label, checked: o.id === props.value, onSelect: () => props.onSelect(o.id) })),
      { x: m.pagePosition.x, y: m.pagePosition.y + m.bounds.size.height + 2 },
    );
  };
  const currentLabel = () => props.options.find((o) => o.id === props.value)?.label ?? props.value;
  return (
    <Button
      ref={(r) => {
        node = r;
      }}
      class="h-10 flex-row items-center justify-between gap-6 rounded-md border bg-background px-3 hover:bg-accent"
      style={{ width: props.width, borderColor: "#C9CDD3" }}
      onPress={() => void open()}
    >
      <Text class="text-sm" style={{ color: "#333333" }}>{currentLabel()}</Text>
      <Image src={chevronDownGray} class="h-3 w-3" style={{ objectFit: "contain" }} />
    </Button>
  );
}

/** 复选框的方框同样自己画（`Checkbox` 也只有行为）。 */
function PrefCheck(props: { checked: boolean; label: string; onToggle: () => void }) {
  return (
    <Button class="flex-row items-center gap-2 rounded px-1 py-0.5 hover:bg-accent" accessibilityLabel={props.label} onPress={props.onToggle}>
      <View class={`h-4 w-4 items-center justify-center rounded-sm border ${props.checked ? "border-primary bg-primary" : "border-muted-foreground"}`}>
        {props.checked ? <Text class="text-xs leading-none text-primary-foreground">✓</Text> : null}
      </View>
      <Text class="text-sm">{props.label}</Text>
    </Button>
  );
}

export function PreferencesDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  engine: () => EngineName;
  chooseEngine: (v: EngineName) => void;
  projectRoot: () => string;
  chooseProjectRoot: () => void;
  flags: Record<PrefFlag, () => boolean>;
  setFlag: (k: PrefFlag, v: boolean) => void;
}) {
  const rootDisplay = () => (props.projectRoot() ? props.projectRoot().replace(/\//g, "\\") : "（尚未设置）");
  return (
    <Dialog
      open={props.open}
      onOpenChange={(e) => props.onOpenChange(e.open)}
      closeOnEscape
      closeOnBackdropPress
      animation="fade"
      accessibilityLabel="偏好设置"
      backdropClass="bg-black/40"
      class="h-full w-full items-center justify-center"
    >
      {/* 面板：弹窗本体铺满整层并居中，真正的面板是它里面这个固定尺寸的 View */}
      <View class="w-[720px] flex-col rounded-lg border border-border bg-background p-8 shadow-xl">
        <Button class="absolute right-4 top-4 rounded px-2 py-1 text-sm hover:bg-accent" accessibilityLabel="关闭" onPress={() => props.onOpenChange(false)}>
          <Text class="text-sm text-muted-foreground">✕</Text>
        </Button>
        <Text class="mb-6 text-lg font-semibold">偏好设置</Text>

        <PrefSection title="LaTeX 引擎">
          <PrefLine label="新建文档的默认引擎">
            <PrefDropdown
              width={240}
              value={props.engine()}
              options={[
                { id: "auto", label: "Auto (XeLaTeX)" },
                { id: "pdflatex", label: "pdfLaTeX" },
                { id: "xelatex", label: "XeLaTeX" },
              ]}
              onSelect={(id) => props.chooseEngine(id as EngineName)}
            />
          </PrefLine>
          <PrefHint text="只影响之后新建的文档；当前文档的引擎在编辑器工具栏里切换。" />
        </PrefSection>

        <PrefSection title="项目">
          <PrefLine label="保存位置">
            <View class="h-10 w-[460px] flex-row items-center rounded-md border px-3" style={{ borderColor: "#E4E6EA", backgroundColor: "#F7F8FA" }}>
              <Text class="flex-1 truncate text-sm" style={{ color: "#4A5058" }}>{rootDisplay()}</Text>
            </View>
            <Button class="h-10 flex-row items-center rounded-md border px-4 hover:bg-accent" style={{ borderColor: "#C9CDD3" }} onPress={props.chooseProjectRoot}>
              <Text class="text-sm" style={{ color: "#333333" }}>更改…</Text>
            </Button>
          </PrefLine>
          <PrefHint text="新建项目会创建在这个文件夹下；已打开的项目不受影响。" />
        </PrefSection>

        <PrefSection title="界面">
          <PrefLine label="侧边栏"><PrefCheck label="显示文件树" checked={props.flags.files()} onToggle={() => props.setFlag("files", !props.flags.files())} /></PrefLine>
          <PrefLine label="面板"><PrefCheck label="显示问题面板" checked={props.flags.problems()} onToggle={() => props.setFlag("problems", !props.flags.problems())} /></PrefLine>
          <PrefLine label="大纲"><PrefCheck label="显示大纲" checked={props.flags.outline()} onToggle={() => props.setFlag("outline", !props.flags.outline())} /></PrefLine>
        </PrefSection>
      </View>
    </Dialog>
  );
}
