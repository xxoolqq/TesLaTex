// 左侧文件树面板（VS 资源管理器样式）：面板头 + 工作区根行 + 展开的条目 + 「新建 .tex」。
// 数据走 props 的访问器（Solid 的细粒度重绘靠它们），动作只回调给 App：
// 组件不碰引擎、磁盘或菜单内容，菜单文字与行为仍由 App 决定。

import { Image, Scroll, Text, View, type ImageAsset, type ViewRef } from "nsh";
import { Button, ResizablePanel } from "nsh/base";
import type { FileEntry } from "./types";
import chevronRight from "./assets/chevron-right.svg";
import chevronDown from "./assets/chevron-down.svg";
import newFileIcon from "./assets/new-file.svg";
import newFolderIcon from "./assets/new-folder.svg";
import refreshIcon from "./assets/refresh.svg";
import collapseAllIcon from "./assets/collapse-all.svg";

/** 文件树根行的动作图标（VS 资源管理器样式）：悬停高亮，提示文字就是名字。 */
function TreeAction(props: { icon: ImageAsset; label: string; onPress: () => void }) {
  return (
    <Button
      accessibilityLabel={props.label}
      tooltip={<View class="rounded border border-border bg-popover px-2 py-1 shadow"><Text class="text-xs">{props.label}</Text></View>}
      class="rounded p-0.5 hover:bg-accent"
      onPress={props.onPress}
    >
      <Image src={props.icon} class="h-4 w-4" style={{ objectFit: "contain" }} />
    </Button>
  );
}

/** 面板本体：`visible` 控制整栏显隐（工具栏的「文件树」开关）。 */
export function FileTreePanel(props: {
  visible: () => boolean;
  rootPath: () => string;
  rootName: () => string;
  files: () => FileEntry[];
  current: () => string;
  /** 编译入口（主文件）：名字前带 ★，和右键菜单的「设为主文件」同一个记号。 */
  main: () => string;
  expanded: () => string[];
  rootOpen: () => boolean;
  onToggleRoot: () => void;
  onOpen: (name: string) => void;
  onEntryMenu: (name: string, at: { x: number; y: number }) => void;
  onBlankMenu: (at: { x: number; y: number }) => void;
  /** ⋯ 溢出菜单：组件只交出按钮锚点，菜单内容由 App 决定。 */
  onMore: (anchor: ViewRef | undefined) => void;
  onNewFile: () => void;
  onNewFolder: () => void;
  onRefresh: () => void;
  onCollapseAll: () => void;
  onNewTex: () => void;
}) {
  let moreRef: ViewRef | undefined;
  return (
    <ResizablePanel size={190} fixed minSize={140} visible={props.visible()} class="flex-col border-r border-border">
      {/* 面板头（VS 资源管理器样式）：「资源管理器」+ 右侧 ⋯ 溢出菜单 */}
      <View class="flex-row items-center justify-between border-b border-border px-2 py-1">
        <Text class="text-xs text-muted-foreground">资源管理器</Text>
        <Button
          ref={(r) => {
            moreRef = r;
          }}
          accessibilityLabel="更多操作"
          class="rounded px-1 hover:bg-accent"
          onPress={() => props.onMore(moreRef)}
        >
          <Text class="text-sm text-muted-foreground">⋯</Text>
        </Button>
      </View>
      {/* 工作区根行：⌄ 根目录名（大写，悬停提示完整路径）+ 新建文件 / 新建文件夹 / 刷新 / 全部折叠 */}
      <View class="flex-row items-center gap-0.5 px-1 py-0.5">
        <Button
          class="flex-1 flex-row items-center gap-1 rounded px-1 py-1 hover:bg-accent"
          tooltip={<View class="rounded border border-border bg-popover px-2 py-1 shadow"><Text class="text-xs">{props.rootPath()}</Text></View>}
          onPress={props.onToggleRoot}
        >
          <Image src={props.rootOpen() ? chevronDown : chevronRight} class="h-3 w-3 shrink-0" style={{ objectFit: "contain" }} />
          <Text class="flex-1 text-xs font-semibold truncate">{props.rootName()}</Text>
        </Button>
        <TreeAction icon={newFileIcon} label="新建文件" onPress={props.onNewFile} />
        <TreeAction icon={newFolderIcon} label="新建文件夹" onPress={props.onNewFolder} />
        <TreeAction icon={refreshIcon} label="刷新" onPress={props.onRefresh} />
        <TreeAction icon={collapseAllIcon} label="全部折叠" onPress={props.onCollapseAll} />
      </View>
      <Scroll class="flex-1" onContextMenu={(e) => props.onBlankMenu(e.pagePosition)}>
        <Each of={props.rootOpen() ? props.files() : []} key="index">
          {(f) => (
            <Button
              class={`w-full items-start rounded-none py-1 ${props.current() === f().name ? "bg-accent" : "hover:bg-accent"}`}
              style={{ paddingLeft: 12 + f().depth * 14 }}
              onPress={() => props.onOpen(f().name)}
              onContextMenu={(e) => props.onEntryMenu(f().name, e.pagePosition)}
            >
              <View class="flex-row items-center">
                {/* 固定宽度的箭头槽：文件也留同样宽的空槽，同一层的文件名才和文件夹名对齐（不然孩子看着像和父文件夹同级） */}
                <View class="w-4 shrink-0 items-center justify-center">
                  <If when={f().dir}>
                    <Image
                      src={props.expanded().includes(f().name) ? chevronDown : chevronRight}
                      class="h-3 w-3"
                      style={{ objectFit: "contain" }}
                    />
                  </If>
                </View>
                <Text
                  class={`${f().dir ? "text-base" : "text-sm"} ${f().editable || f().dir ? "" : "text-muted-foreground"}`}
                  style={f().dir ? { color: "#8250DF", fontFamily: "SimSun, 宋体, NSimSun", fontWeight: 700 } : f().editable ? { color: "#0084D1" } : undefined}
                >
                  {f().name === props.main() ? "★ " : ""}
                  {f().name.slice(f().name.lastIndexOf("/") + 1)}
                </Text>
              </View>
            </Button>
          )}
        </Each>
      </Scroll>
      <View class="border-t border-border">
        <Button class="w-full rounded-none px-3 py-1 hover:bg-accent" onPress={props.onNewTex}>
          <Text class="text-sm text-muted-foreground">＋ 新建 .tex</Text>
        </Button>
      </View>
    </ResizablePanel>
  );
}
