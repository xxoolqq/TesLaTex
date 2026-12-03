//! The platform's "open a file" / "open a folder" dialogs, so the app can
//! open a document or a whole project from anywhere on disk (`Picker.pickFiles`
//! hands over bytes but never the path, which the engine needs: a document is
//! compiled from its folder).
#![cfg(windows)]

use std::ffi::c_void;

use windows_sys::Win32::Foundation::HWND;
use windows_sys::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL, COINIT_APARTMENTTHREADED,
};
use windows_sys::Win32::UI::Controls::Dialogs::{
    GetOpenFileNameW, GetSaveFileNameW, OFN_EXPLORER, OFN_FILEMUSTEXIST, OFN_HIDEREADONLY, OFN_NOCHANGEDIR,
    OFN_OVERWRITEPROMPT, OFN_PATHMUSTEXIST, OPENFILENAMEW,
};
use windows_sys::Win32::UI::Shell::{
    FileOpenDialog, ShellExecuteW, SHCreateItemFromParsingName, FOS_FORCEFILESYSTEM, FOS_NOCHANGEDIR,
    FOS_PICKFOLDERS, SIGDN_FILESYSPATH,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, SW_SHOWNORMAL};
use windows_sys::core::{GUID, HRESULT, PCWSTR};

/// Opens `url` (or any file) in whatever the user's system opens it with:
/// the default browser for a web address. `Err`: the shell refused it.
pub fn open_url(url: &str) -> Result<(), String> {
    // SAFETY: `open` and `target` outlive the call; ShellExecuteW only reads them.
    unsafe {
        let open = wide("open");
        let target = wide(url);
        let r = ShellExecuteW(
            GetForegroundWindow(),
            open.as_ptr(),
            target.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        );
        // A value above 32 is a success; 32 and below is the shell's error code.
        if r as usize > 32 {
            Ok(())
        } else {
            Err(format!("系统没能打开这个地址（ShellExecute 返回 {}）", r as usize))
        }
    }
}

/// Opens `path` in Explorer: a folder opens as a window, a file is selected
/// in its folder (`explorer /select,"…"`). `Err`: the shell refused it.
pub fn reveal_in_explorer(path: &str) -> Result<(), String> {
    let is_dir = std::fs::metadata(path).map(|m| m.is_dir()).unwrap_or(false);
    // SAFETY: `open`/`target`/`params` outlive the call; ShellExecuteW only reads them.
    unsafe {
        let open = wide("open");
        let (target, params) = if is_dir {
            (wide(path), Vec::new())
        } else {
            (wide("explorer.exe"), wide(&format!("/select,\"{path}\"")))
        };
        let r = ShellExecuteW(
            GetForegroundWindow(),
            open.as_ptr(),
            target.as_ptr(),
            if params.is_empty() { std::ptr::null() } else { params.as_ptr() },
            std::ptr::null(),
            SW_SHOWNORMAL,
        );
        if r as usize > 32 {
            Ok(())
        } else {
            Err(format!("资源管理器没能打开这个路径（ShellExecute 返回 {}）", r as usize))
        }
    }
}

/// A wide, double-NUL terminated filter list: `("LaTeX", "*.tex"), …`.
fn wide_filter(filters: &[(&str, &str)]) -> Vec<u16> {
    let mut out = Vec::new();
    for (label, pattern) in filters {
        out.extend(label.encode_utf16());
        out.push(0);
        out.extend(pattern.encode_utf16());
        out.push(0);
    }
    out.push(0);
    out
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}

/// Shows the "open" dialog owned by the foreground window (the app's, as the
/// user just clicked its menu), starting in `dir`; the chosen file's path,
/// or `None` when cancelled (`Err`: the dialog could not be shown).
pub fn pick_open_file(
    title: &str,
    dir: &str,
    filters: &[(&str, &str)],
    def_ext: &str,
) -> Result<Option<String>, String> {
    // SAFETY: every pointer below refers to a buffer that outlives the call,
    // and the struct is the documented layout for its `lStructSize`.
    unsafe {
        let filter = wide_filter(filters);
        let mut file = vec![0u16; 32768];
        let initial = wide(dir);
        let caption = wide(title);
        let ext = wide(def_ext);
        let owner: HWND = GetForegroundWindow();
        let mut ofn: OPENFILENAMEW = std::mem::zeroed();
        ofn.lStructSize = std::mem::size_of::<OPENFILENAMEW>() as u32;
        ofn.hwndOwner = owner;
        ofn.lpstrFilter = filter.as_ptr();
        ofn.nFilterIndex = 1;
        ofn.lpstrFile = file.as_mut_ptr();
        ofn.nMaxFile = file.len() as u32;
        ofn.lpstrInitialDir = initial.as_ptr();
        ofn.lpstrTitle = caption.as_ptr();
        ofn.lpstrDefExt = ext.as_ptr();
        ofn.Flags = OFN_EXPLORER | OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR | OFN_HIDEREADONLY;
        if GetOpenFileNameW(&mut ofn) == 0 {
            return Ok(None);
        }
        let len = file.iter().position(|&c| c == 0).unwrap_or(0);
        let picked = String::from_utf16_lossy(&file[..len]);
        if picked.is_empty() {
            return Ok(None);
        }
        Ok(Some(picked))
    }
}

/// Shows the "save as" dialog (the same owner, starting in `dir` with `name`
/// prefilled; the platform asks before overwriting): the chosen path, or
/// `None` when cancelled (`Err`: the dialog could not be shown).
pub fn pick_save_file(title: &str, dir: &str, name: &str, filters: &[(&str, &str)], def_ext: &str) -> Result<Option<String>, String> {
    // SAFETY: as `pick_open_file`.
    unsafe {
        let filter = wide_filter(filters);
        let mut file = vec![0u16; 32768];
        for (i, c) in name.encode_utf16().chain([0]).enumerate() {
            file[i] = c;
        }
        let initial = wide(dir);
        let caption = wide(title);
        let ext = wide(def_ext);
        let owner: HWND = GetForegroundWindow();
        let mut ofn: OPENFILENAMEW = std::mem::zeroed();
        ofn.lStructSize = std::mem::size_of::<OPENFILENAMEW>() as u32;
        ofn.hwndOwner = owner;
        ofn.lpstrFilter = filter.as_ptr();
        ofn.nFilterIndex = 1;
        ofn.lpstrFile = file.as_mut_ptr();
        ofn.nMaxFile = file.len() as u32;
        ofn.lpstrInitialDir = initial.as_ptr();
        ofn.lpstrTitle = caption.as_ptr();
        ofn.lpstrDefExt = ext.as_ptr();
        ofn.Flags = OFN_EXPLORER | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR | OFN_OVERWRITEPROMPT;
        if GetSaveFileNameW(&mut ofn) == 0 {
            return Ok(None);
        }
        let len = file.iter().position(|&c| c == 0).unwrap_or(0);
        let picked = String::from_utf16_lossy(&file[..len]);
        if picked.is_empty() {
            return Ok(None);
        }
        Ok(Some(picked))
    }
}

// ---- 「打开项目」：选目录。IFileOpenDialog + FOS_PICKFOLDERS（Vista 起的资源管理器风格对话框，
// 和选文件那份观感一致）。windows-sys 0.61 不再带 COM 接口结构体，这里按文档的 vtable 布局
// 自己声明用到的几个槽位；没用到的槽位只占指针宽度（usize），永远不会被调。

const IID_I_FILE_OPEN_DIALOG: GUID = GUID::from_u128(0xd57c7288_d4ad_4768_be02_9d969532d960);
const IID_I_SHELL_ITEM: GUID = GUID::from_u128(0x43826d1e_e718_42ee_bc55_a1e261c37bfe);

/// IUnknown 的前三个槽位；所有 COM 接口共用这个头部，Release 走它。
#[repr(C)]
struct ComVtbl {
    _query_interface: usize,
    _add_ref: usize,
    release: unsafe extern "system" fn(this: *mut c_void) -> u32,
}

/// IFileDialog 到 GetResult 为止的槽位（IUnknown → IModalWindow::Show → IFileDialog）。
#[repr(C)]
struct FileOpenDialogVtbl {
    base: ComVtbl,
    show: unsafe extern "system" fn(this: *mut c_void, owner: HWND) -> HRESULT,
    _set_file_types: usize,
    _set_file_type_index: usize,
    _get_file_type_index: usize,
    _advise: usize,
    _unadvise: usize,
    set_options: unsafe extern "system" fn(this: *mut c_void, fos: u32) -> HRESULT,
    get_options: unsafe extern "system" fn(this: *mut c_void, fos: *mut u32) -> HRESULT,
    _set_default_folder: usize,
    set_folder: unsafe extern "system" fn(this: *mut c_void, item: *mut c_void) -> HRESULT,
    _get_folder: usize,
    _get_current_selection: usize,
    _set_file_name: usize,
    _get_file_name: usize,
    set_title: unsafe extern "system" fn(this: *mut c_void, text: PCWSTR) -> HRESULT,
    _set_ok_button_label: usize,
    _set_file_name_label: usize,
    get_result: unsafe extern "system" fn(this: *mut c_void, item: *mut *mut c_void) -> HRESULT,
}

/// IShellItem 到 GetDisplayName 为止的槽位。
#[repr(C)]
struct ShellItemVtbl {
    base: ComVtbl,
    _bind_to_handler: usize,
    _get_parent: usize,
    get_display_name: unsafe extern "system" fn(this: *mut c_void, sigdn: i32, name: *mut PCWSTR) -> HRESULT,
}

/// `p` 是活着的 COM 接口指针（或 null）；调用处在 unsafe 块里。
fn release(p: *mut c_void) {
    // SAFETY: `p` 非 null 时指向活着的 COM 对象，头部就是 IUnknown 的 vtable。
    unsafe {
        if !p.is_null() {
            let vt = *(p as *const *const ComVtbl);
            ((*vt).release)(p);
        }
    }
}

/// Shows the "open folder" dialog owned by the foreground window, starting in
/// `dir`; the chosen folder's path, or `None` when cancelled (`Err`: the dialog
/// could not be shown). Runs on a blocking thread, so COM is initialized here.
pub fn pick_folder(title: &str, dir: &str) -> Result<Option<String>, String> {
    // SAFETY: 每个指针要么指向下面活得比调用久的缓冲，要么是 COM 交给我们的接口/字符串，
    // 用完按配对关系 Release / CoTaskMemFree。
    unsafe {
        // S_OK/S_FALSE 才是本线程初始化的，离开时才 CoUninitialize；RPC_E_CHANGED_MODE 等不动它。
        let com_owned = CoInitializeEx(std::ptr::null(), COINIT_APARTMENTTHREADED as u32) >= 0;
        let r = pick_folder_inner(title, dir);
        if com_owned {
            CoUninitialize();
        }
        r
    }
}

/// 调用者已初始化 COM（见 `pick_folder`）。
fn pick_folder_inner(title: &str, dir: &str) -> Result<Option<String>, String> {
    // SAFETY: 同 `pick_folder`：缓冲活得比调用久，COM 接口/字符串按配对关系释放。
    unsafe {
        let mut dlg: *mut c_void = std::ptr::null_mut();
        let hr = CoCreateInstance(&FileOpenDialog, std::ptr::null_mut(), CLSCTX_ALL, &IID_I_FILE_OPEN_DIALOG, &mut dlg);
        if hr < 0 || dlg.is_null() {
            return Err(format!("系统没能创建文件夹对话框（CoCreateInstance 返回 {hr:#010x}）"));
        }
        let vt = &*(*(dlg as *const *const FileOpenDialogVtbl));
        let fail = |msg: &str, hr: HRESULT| -> String { format!("{msg}（返回 {hr:#010x}）") };

        let mut options: u32 = 0;
        let mut hr = ((*vt).get_options)(dlg, &mut options);
        if hr < 0 {
            release(dlg);
            return Err(fail("读对话框选项失败", hr));
        }
        hr = ((*vt).set_options)(dlg, options | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_NOCHANGEDIR);
        if hr < 0 {
            release(dlg);
            return Err(fail("设置选目录模式失败", hr));
        }
        let caption = wide(title);
        hr = ((*vt).set_title)(dlg, caption.as_ptr());
        if hr < 0 {
            release(dlg);
            return Err(fail("设置对话框标题失败", hr));
        }
        // 起始目录：失败不致命（对话框从默认位置开）。
        if !dir.is_empty() {
            let initial = wide(dir);
            let mut item: *mut c_void = std::ptr::null_mut();
            if SHCreateItemFromParsingName(initial.as_ptr(), std::ptr::null_mut(), &IID_I_SHELL_ITEM, &mut item) >= 0 {
                ((*vt).set_folder)(dlg, item);
                release(item);
            }
        }
        hr = ((*vt).show)(dlg, GetForegroundWindow());
        if hr < 0 {
            // 取消（ERROR_CANCELLED）也走这里：和选文件对话框一样当 None。
            release(dlg);
            return Ok(None);
        }
        let mut picked: *mut c_void = std::ptr::null_mut();
        hr = ((*vt).get_result)(dlg, &mut picked);
        release(dlg);
        if hr < 0 || picked.is_null() {
            return Err(fail("取选中的目录失败", hr));
        }
        let ivt = &*(*(picked as *const *const ShellItemVtbl));
        let mut path: PCWSTR = std::ptr::null();
        hr = ((*ivt).get_display_name)(picked, SIGDN_FILESYSPATH, &mut path);
        let out = if hr >= 0 && !path.is_null() {
            let mut len = 0;
            while *path.add(len) != 0 {
                len += 1;
            }
            Some(String::from_utf16_lossy(std::slice::from_raw_parts(path, len)))
        } else {
            None
        };
        if !path.is_null() {
            CoTaskMemFree(path as *const c_void);
        }
        release(picked);
        match out {
            Some(p) if !p.is_empty() => Ok(Some(p)),
            _ => Err(fail("读目录路径失败", hr)),
        }
    }
}
