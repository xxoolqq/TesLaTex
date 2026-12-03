// 编辑器下方的问题面板、右侧的大纲、底部状态栏：纯展示组件。
// 数据与动作都由 App 通过访问器/回调传入，组件不读全局状态。

import { Scroll, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { OutlineEntry, Problem } from "./types";

/** 问题面板：点一条跳到源码对应位置。 */
export function ProblemsPanel(props: { open: boolean; items: () => Problem[]; onJump: (p: Problem) => void }) {
  return (
    <If when={props.open}>
      <View class="max-h-[38%] flex-col border-t border-border">
        <View class="flex-row items-center justify-between bg-muted px-3 py-1">
          <Text class="text-xs font-medium">问题</Text>
          <Text class="text-xs text-muted-foreground">{props.items().length ? `${props.items().length} 条` : "无"}</Text>
        </View>
        <Scroll class="flex-1">
          <Each of={props.items()} key="index">
            {(p) => (
              <Button class="w-full items-start rounded-none px-3 py-1 hover:bg-accent" onPress={() => props.onJump(p())}>
                <Text class="text-xs">
                  <Text class={p().severity === "error" ? "text-red-600" : "text-amber-600"}>{p().severity} </Text>
                  <Text class="text-muted-foreground">{p().file}:{p().line}:{p().col} </Text>
                  {p().message}
                </Text>
              </Button>
            )}
          </Each>
        </Scroll>
      </View>
    </If>
  );
}

/** 大纲面板：书签（需要 hyperref）按层级缩进，右侧是页码。 */
export function OutlinePanel(props: { open: boolean; items: () => { e: OutlineEntry; depth: number }[] }) {
  return (
    <If when={props.open}>
      <Scroll class="max-h-[40%] border-b border-border">
        <Each of={props.items()} key="index">
          {(it) => (
            <View class="flex-row items-center px-3 py-0.5">
              <Text class="flex-1 text-xs truncate">{"　".repeat(it().depth)}{it().e.t}</Text>
              <Text class="text-xs text-muted-foreground">{it().e.p}</Text>
            </View>
          )}
        </Each>
        <If when={!props.items().length}>
          <Text class="px-3 py-2 text-xs text-muted-foreground">（需要 hyperref 的书签，或还没有构建）</Text>
        </If>
      </Scroll>
    </If>
  );
}

/** 底部状态栏：左边一行提示（或操作反馈），右边「主文件 · 目录」。 */
export function StatusBar(props: { notice: () => string; workspace: () => string }) {
  return (
    <View class="flex-row items-center gap-3 border-t border-border bg-muted px-3 py-1">
      <Text class="text-xs text-muted-foreground truncate">{props.notice() || "双击右侧 PDF 可跳到源码；光标停留处会在右侧高亮"}</Text>
      <View class="flex-1" />
      <Text class="text-xs text-muted-foreground">{props.workspace()}</Text>
    </View>
  );
}
