using System;
using System.IO;
using System.Runtime.InteropServices;

internal static class RecycleBin
{
    const uint RecycleOnDelete = 0x00080000, EarlyFailure = 0x00100000, AddUndoRecord = 0x20000000;
    const uint Silent = 0x0004, NoErrorUi = 0x0400, FilesOnly = 0x0080, NoConnectedElements = 0x2000;
    static readonly Guid ShellItem = new Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE");
    static readonly Guid FileOperation = new Guid("3AD05575-8857-4850-9277-11B85BDB8E09");

    internal static void Move(string path)
    {
        if (new DriveInfo(Path.GetPathRoot(path)).DriveType != DriveType.Fixed || (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
            throw new IOException("此位置无法安全移到回收站，已保留原文件。");
        Guid iid = ShellItem;
        IntPtr item = IntPtr.Zero;
        IFileOperation operation = null;
        try {
            Marshal.ThrowExceptionForHR(SHCreateItemFromParsingName(path, IntPtr.Zero, ref iid, out item));
            operation = (IFileOperation)Activator.CreateInstance(Type.GetTypeFromCLSID(FileOperation, true));
            operation.SetOperationFlags(RecycleOnDelete | EarlyFailure | AddUndoRecord | Silent | NoErrorUi | FilesOnly | NoConnectedElements);
            operation.DeleteItem(item, IntPtr.Zero);
            operation.PerformOperations();
            if (operation.GetAnyOperationsAborted() || File.Exists(path)) throw new IOException("Windows 未能将原文件移到回收站，已保留原文件。");
        } finally {
            if (operation != null) Marshal.ReleaseComObject(operation);
            if (item != IntPtr.Zero) Marshal.Release(item);
        }
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    static extern int SHCreateItemFromParsingName(string path, IntPtr binding, ref Guid iid, out IntPtr item);

    [ComImport, Guid("947AAB5F-0A5C-4C13-B4D6-4BF7836FC9F8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IFileOperation
    {
        uint Advise(IntPtr listener);
        void Unadvise(uint cookie);
        void SetOperationFlags(uint flags);
        void SetProgressMessage([MarshalAs(UnmanagedType.LPWStr)] string message);
        void SetProgressDialog(IntPtr dialog);
        void SetProperties(IntPtr properties);
        void SetOwnerWindow(IntPtr window);
        void ApplyPropertiesToItem(IntPtr item);
        void ApplyPropertiesToItems(IntPtr items);
        void RenameItem(IntPtr item, [MarshalAs(UnmanagedType.LPWStr)] string name, IntPtr listener);
        void RenameItems(IntPtr items, [MarshalAs(UnmanagedType.LPWStr)] string name);
        void MoveItem(IntPtr item, IntPtr folder, [MarshalAs(UnmanagedType.LPWStr)] string name, IntPtr listener);
        void MoveItems(IntPtr items, IntPtr folder);
        void CopyItem(IntPtr item, IntPtr folder, [MarshalAs(UnmanagedType.LPWStr)] string name, IntPtr listener);
        void CopyItems(IntPtr items, IntPtr folder);
        void DeleteItem(IntPtr item, IntPtr listener);
        void DeleteItems(IntPtr items);
        void NewItem(IntPtr folder, uint attributes, [MarshalAs(UnmanagedType.LPWStr)] string name, [MarshalAs(UnmanagedType.LPWStr)] string template, IntPtr listener);
        void PerformOperations();
        [return: MarshalAs(UnmanagedType.Bool)] bool GetAnyOperationsAborted();
    }
}
