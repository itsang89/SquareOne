import React from 'react';

export const LoadingSkeleton: React.FC<{ className?: string }> = ({ className = '' }) => {
  return (
    <div className={`neo-skeleton border-2 border-black ${className}`} />
  );
};

export const TransactionSkeleton: React.FC = () => (
  <div className="border-2 border-black p-4 bg-white dark:bg-zinc-900 shadow-neo-sm flex items-center gap-4 mb-3">
    <LoadingSkeleton className="w-10 h-10 shrink-0" />
    <div className="flex-1 space-y-2">
      <LoadingSkeleton className="h-4 w-3/4" />
      <LoadingSkeleton className="h-3 w-1/2" />
    </div>
    <LoadingSkeleton className="w-16 h-6" />
  </div>
);

export const FriendSkeleton: React.FC = () => (
  <div className="border-2 border-black p-4 bg-white dark:bg-zinc-900 shadow-neo flex items-center justify-between gap-3">
    <div className="flex items-center gap-3 flex-1">
      <LoadingSkeleton className="w-12 h-12 rounded-full shrink-0" />
      <div className="space-y-2 flex-1">
        <LoadingSkeleton className="h-4 w-32" />
        <LoadingSkeleton className="h-3 w-20" />
      </div>
    </div>
    <div className="space-y-2 flex flex-col items-end">
      <LoadingSkeleton className="h-5 w-20" />
      <LoadingSkeleton className="h-4 w-16" />
    </div>
  </div>
);
